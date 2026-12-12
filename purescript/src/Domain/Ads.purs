-- | Lérins Press native book recommendation & ads engine (2026-12-10).
-- |
-- | Only advertises released books Lérins Press publishes and sells itself,
-- | synced automatically from https://press.merecatholicity.com/rss.xml and
-- | weighted by https://press.merecatholicity.com/schedule/ so the priority
-- | window of the release schedule (default: first 30%) receives the target
-- | impression share (default: 50%).
-- |
-- | Pure data, clamps, context classification, fallback chains, Pareto schedule
-- | weighting, and deterministic seeded selection. Consumed by comments-worker
-- | and the lazy client ad/admin chunks.
module Domain.Ads
  ( AdsSettings
  , AdItem
  , AdContext
  , WeightedItem
  , AdPick
  , defaults
  , feedEveryRange
  , topicEveryRange
  , topSchedulePctRange
  , topWeightPctRange
  , refreshMinsRange
  , clampFeedEvery
  , clampTopicEvery
  , clampTopSchedulePct
  , clampTopWeightPct
  , clampRefreshMins
  , switchFrom
  , optInSwitchFrom
  , surfaceEnabled
  , bucketForCollection
  , inferCollection
  , fallbackChain
  , workSlugForPage
  , authorHintForPage
  , isTopTierRank
  , classifyContext
  , weightPool
  , pickAd
  , hashSeed
  ) where

import Prelude

import Data.Array as A
import Data.Enum (fromEnum)
import Data.Foldable (foldl, sum)
import Data.Int (toNumber)
import Data.Int.Bits (shl, zshr, xor, (.&.))
import Data.Maybe (Maybe(..), fromMaybe)
import Data.String as S
import Data.String.CodeUnits (singleton, toCharArray)

type AdsSettings =
  { enabled :: Boolean
  , railOn :: Boolean
  , homeOn :: Boolean
  , feedOn :: Boolean
  , forumIndexOn :: Boolean
  , forumCatOn :: Boolean
  , topicOn :: Boolean
  , searchOn :: Boolean
  , libraryIndexOn :: Boolean
  , libraryOn :: Boolean
  , articlesOn :: Boolean
  , journalIndexOn :: Boolean
  , journalArticleOn :: Boolean
  , feedEvery :: Int
  , topicEvery :: Int
  , topSchedulePct :: Int
  , topWeightPct :: Int
  , refreshMins :: Int
  }

type AdItem =
  { slug :: String
  , title :: String
  , author :: String
  , collection :: String
  , collectionName :: String
  , seriesNo :: Int
  , description :: String
  , url :: String
  , cover :: String
  , released :: String
  , scheduleRank :: Int
  }

type AdContext =
  { surface :: String
  , page :: String
  , shelf :: String
  , cat :: String
  , text :: String
  }

type WeightedItem =
  { item :: AdItem
  , weight :: Number
  , topTier :: Boolean
  , ownWork :: Boolean
  }

type AdPick =
  { item :: AdItem
  , bucket :: String
  , ownWork :: Boolean
  , topTier :: Boolean
  , weight :: Number
  }

defaults :: AdsSettings
defaults =
  { enabled: true
  , railOn: true
  , homeOn: true
  , feedOn: true
  , forumIndexOn: true
  , forumCatOn: true
  , topicOn: true
  , searchOn: true
  , libraryIndexOn: true
  , libraryOn: true
  , articlesOn: true
  , journalIndexOn: false
  , journalArticleOn: false
  , feedEvery: 7
  , topicEvery: 8
  , topSchedulePct: 30
  , topWeightPct: 50
  , refreshMins: 60
  }

feedEveryRange :: { min :: Int, max :: Int }
feedEveryRange = { min: 3, max: 30 }

topicEveryRange :: { min :: Int, max :: Int }
topicEveryRange = { min: 4, max: 40 }

topSchedulePctRange :: { min :: Int, max :: Int }
topSchedulePctRange = { min: 5, max: 100 }

topWeightPctRange :: { min :: Int, max :: Int }
topWeightPctRange = { min: 10, max: 95 }

refreshMinsRange :: { min :: Int, max :: Int }
refreshMinsRange = { min: 10, max: 1440 }

clampInt :: Int -> Int -> Int -> Int
clampInt lo hi n =
  if n < lo then lo
  else if n > hi then hi
  else n

clampFeedEvery :: Int -> Int
clampFeedEvery = clampInt feedEveryRange.min feedEveryRange.max

clampTopicEvery :: Int -> Int
clampTopicEvery = clampInt topicEveryRange.min topicEveryRange.max

clampTopSchedulePct :: Int -> Int
clampTopSchedulePct = clampInt topSchedulePctRange.min topSchedulePctRange.max

clampTopWeightPct :: Int -> Int
clampTopWeightPct = clampInt topWeightPctRange.min topWeightPctRange.max

clampRefreshMins :: Int -> Int
clampRefreshMins = clampInt refreshMinsRange.min refreshMinsRange.max

-- | Default-ON polarity (like Domain.Wall.enabledFrom): only an explicit "0"
-- | or "false" disables a switch.
switchFrom :: String -> Boolean
switchFrom raw =
  let s = S.toLower (S.trim raw)
  in not (s == "0" || s == "false")

-- | Default-OFF polarity (for opt-in surfaces such as Journal): only an
-- | explicit "1" or "true" enables a switch.
optInSwitchFrom :: String -> Boolean
optInSwitchFrom raw =
  let s = S.toLower (S.trim raw)
  in s == "1" || s == "true"

surfaceEnabled :: AdsSettings -> String -> Boolean
surfaceEnabled s surface =
  if not s.enabled then false
  else case surface of
    "rail" -> s.railOn
    "home" -> s.homeOn
    "feed" -> s.feedOn
    "forum_index" -> s.forumIndexOn
    "forum_cat" -> s.forumCatOn
    "topic" -> s.topicOn
    "search" -> s.searchOn
    "library_index" -> s.libraryIndexOn
    "library" -> s.libraryOn
    "articles" -> s.articlesOn
    "journal_index" -> s.journalIndexOn
    "journal_article" -> s.journalArticleOn
    _ -> false

-- | Classify a Lérins Press collection slug into one of the three broad ad buckets:
-- |   "politics"  -> Lérins America
-- |   "classics"  -> Classics, Chesterton, MacDonald, Schoolhouse, Hidden Books
-- |   "religious" -> Newman, Fathers, Devotions, Reformation, Originals/miscellaneous
bucketForCollection :: String -> String
bucketForCollection col = case S.toLower (S.trim col) of
  "lerins-america" -> "politics"
  "lerins-classics" -> "classics"
  "lerins-chesterton" -> "classics"
  "lerins-macdonald" -> "classics"
  "lerins-schoolhouse" -> "classics"
  "lerins-hidden-books" -> "classics"
  _ -> "religious"

-- | Infer a collection slug from RSS item fields when full catalogue JSON is
-- | unavailable, so a pure rss.xml sync still classifies every book cleanly.
inferCollection :: { slug :: String, author :: String, title :: String, description :: String } -> String
inferCollection it =
  let
    sl = S.toLower it.slug
    au = S.toLower it.author
    hay = S.toLower (it.title <> " " <> it.description)
    has p = S.contains (S.Pattern p) hay
  in
    if S.take 7 sl == "newman-" || S.contains (S.Pattern "newman") au then "lerins-newman"
    else if S.contains (S.Pattern "chesterton") au then "lerins-chesterton"
    else if S.contains (S.Pattern "macdonald") au then "lerins-macdonald"
    else if has "lérins america" || has "lerins america" || has "american republic" || has "federalist" then "lerins-america"
    else if has "lérins fathers" || has "lerins fathers" || sl == "the-commonitory" then "lerins-fathers"
    else if has "lérins reformation" || has "lerins reformation" then "lerins-reformation"
    else if has "lérins classics" || has "lerins classics" then "lerins-classics"
    else if has "lérins schoolhouse" || has "lerins schoolhouse" then "lerins-schoolhouse"
    else if has "lérins hidden" || has "lerins hidden" then "lerins-hidden-books"
    else if has "lérins devotions" || has "lerins devotions" || sl == "the-confessions-of-st-augustine" || sl == "the-imitation-of-christ" then "lerins-devotions"
    else "miscellaneous"

-- | Best-effort bucket fallback chains:
-- |   Politics  -> Politics (American) -> Classics -> Religious
-- |   Religious -> Religious -> Classics -> Politics
-- |   Classics / catch-all -> Classics -> Religious -> Politics
fallbackChain :: String -> Array String
fallbackChain bucket =
  if bucket == "politics" then [ "politics", "classics", "religious" ]
  else if bucket == "religious" then [ "religious", "classics", "politics" ]
  else [ "classics", "religious", "politics" ]

cleanPageName :: String -> String
cleanPageName raw =
  let
    s0 = S.toLower (S.trim raw)
    parts = S.split (S.Pattern "/") s0
    lastPart = fromMaybe s0 (A.last parts)
    noQuery = fromMaybe lastPart (A.head (S.split (S.Pattern "?") lastPart))
    noHash = fromMaybe noQuery (A.head (S.split (S.Pattern "#") noQuery))
  in
    noHash

-- | Direct Library page -> Lérins Press title slug table. A match is used ONLY
-- | when that slug is actually present in the released RSS catalogue; otherwise
-- | the engine falls back to released books (never advertising unpublished titles).
workMapText :: String
workMapText =
  """apologia.html newman-apologia
grammar.html newman-grammar
oxford-sermons.html newman-oxford-sermons
miracles.html newman-miracles
arians.html newman-arians
development.html newman-development
idea.html newman-idea
commonitory.html the-commonitory
confessions.html the-confessions-of-st-augustine
heretics.html heretics-and-orthodoxy
orthodoxy.html heretics-and-orthodoxy
everlasting.html the-everlasting-man-and-the-thing
catena-matthew.html catena-aurea-on-st-matthew
catena-mark.html catena-aurea-on-st-mark
catena-luke.html catena-aurea-on-st-luke
catena-john.html catena-aurea-on-st-john
luther-primary.html the-ninety-five-theses-the-bondage-of-the-will
bondage.html the-ninety-five-theses-the-bondage-of-the-will
institutes.html calvin-institutes
ignatius.html the-apostolic-fathers
clement.html the-apostolic-fathers
didache.html the-apostolic-fathers
justin.html the-first-and-second-apologies-of-st-justin-martyr
cyril.html the-catechetical-lectures-of-st-cyril-of-jerusalem
incarnation.html on-the-incarnation-of-the-word
cityofgod.html the-city-of-god
cassian-prayer.html the-conferences-of-john-cassian
benedict-rule.html the-holy-rule-of-st-benedict
damascus.html an-exact-exposition-of-the-orthodox-faith
law.html a-serious-call-to-a-devout-and-holy-life
iliad.html the-iliad
odyssey.html the-odyssey
republic.html the-republic
marcus.html meditations
tracts-times.html newman-tracts-times
parochial1.html newman-parochial1
parochial2.html newman-parochial2
parochial3.html newman-parochial3
parochial4.html newman-parochial4
parochial5.html newman-parochial5
parochial6.html newman-parochial6
parochial7.html newman-parochial7
parochial8.html newman-parochial8
british-critic.html newman-british-critic
viamedia1.html newman-viamedia1
viamedia2.html newman-viamedia2
justification.html newman-justification
subjects.html newman-subjects
loss-and-gain.html newman-loss-and-gain
discourses.html newman-discourses
sermon-notes.html newman-sermon-notes
anglicans1.html newman-anglicans1
present-position.html newman-present-position
callista.html newman-callista
occasions.html newman-occasions
consulting.html newman-consulting
pusey.html newman-pusey
gerontius.html newman-gerontius
norfolk.html newman-norfolk
athanasius1.html newman-athanasius1
athanasius2.html newman-athanasius2
meditations.html newman-meditations
faith-prejudice.html newman-faith-prejudice
athanasius-tracts.html newman-athanasius-tracts
essays1.html newman-essays1
essays2.html newman-essays2
tracts-theological.html newman-tracts-theological
arguments.html newman-arguments
historical1.html newman-historical1
historical2.html newman-historical2
historical3.html newman-historical3
sayings.html newman-sayings
addresses.html newman-addresses"""

workPairs :: Array { page :: String, slug :: String }
workPairs = A.mapMaybe parseLine (S.split (S.Pattern "\n") workMapText)
  where
  parseLine ln = case S.split (S.Pattern " ") (S.trim ln) of
    [ p, s ] -> Just { page: p, slug: s }
    _ -> Nothing

workSlugForPage :: String -> String
workSlugForPage rawPage =
  let p = cleanPageName rawPage
  in case A.find (\r -> r.page == p) workPairs of
    Just r -> r.slug
    Nothing -> ""

authorHintForPage :: String -> String
authorHintForPage rawPage =
  let
    p = cleanPageName rawPage
    mapped = workSlugForPage p
  in
    if S.take 7 mapped == "newman-" then "newman"
    else if p == "cityofgod.html" || p == "confessions.html" || p == "ondoctrine.html" || p == "enchiridion.html" || p == "onbaptism.html" then "augustine"
    else if p == "heretics.html" || p == "orthodoxy.html" || p == "everlasting.html" then "chesterton"
    else if p == "commonitory.html" then "vincent"
    else ""

-- | Whether a 0-indexed schedule rank lies within the top `topSchedulePct`%
-- | priority window of `totalScheduled` scheduled titles.
isTopTierRank :: Int -> Int -> Int -> Boolean
isTopTierRank scheduleRank totalScheduled topSchedulePct =
  if scheduleRank < 0 || totalScheduled <= 0 then false
  else
    let
      pct = clampTopSchedulePct topSchedulePct
      cutoff = max 1 ((totalScheduled * pct + 99) / 100)
    in
      scheduleRank < cutoff

isAlphaNum :: Char -> Boolean
isAlphaNum c =
  (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')

tokenize :: String -> Array String
tokenize raw =
  let
    cs = toCharArray (S.toLower raw)
    step acc c =
      if isAlphaNum c then
        { cur: acc.cur <> singleton c, out: acc.out }
      else if S.length acc.cur >= 3 then
        { cur: "", out: A.snoc acc.out acc.cur }
      else
        { cur: "", out: acc.out }
    fin = foldl step { cur: "", out: [] } cs
  in
    if S.length fin.cur >= 3 then A.snoc fin.out fin.cur else fin.out

politicsWords :: Array String
politicsWords =
  [ "politics", "political", "america", "american", "americans", "constitution"
  , "constitutional", "congress", "senate", "president", "presidential", "election"
  , "elections", "vote", "voter", "voting", "republican", "republicans", "democrat"
  , "democrats", "federalist", "founding", "lincoln", "jefferson", "washington"
  , "madison", "hamilton", "adams", "tocqueville", "supreme", "policy", "policies"
  , "legislation", "government", "civic", "liberty", "democracy", "republic"
  , "parliament", "amendment", "tariff", "campaign", "governor", "statesman"
  ]

religiousWords :: Array String
religiousWords =
  [ "god", "christ", "christian", "christianity", "jesus", "spirit", "trinity"
  , "church", "churches", "bible", "biblical", "scripture", "scriptures", "gospel"
  , "psalm", "psalms", "prayer", "pray", "prayers", "saint", "saints", "fathers"
  , "patristic", "augustine", "newman", "aquinas", "vincent", "commonitory"
  , "luther", "lutheran", "calvin", "reformed", "reformation", "catholic"
  , "catholicism", "orthodox", "orthodoxy", "protestant", "anglican", "presbyterian"
  , "baptism", "eucharist", "communion", "liturgy", "liturgical", "mass", "theology"
  , "theological", "doctrine", "dogma", "council", "councils", "nicaea", "nicene"
  , "chalcedon", "creed", "grace", "salvation", "faith", "sin", "mercy", "bishop"
  , "bishops", "pope", "papacy", "papal", "monk", "monastic", "sermon", "sermons"
  , "devotion", "devotions", "imitation", "confessions", "heresy", "arian", "arians"
  , "apologia", "miracles", "apostolic", "catechism", "rosary", "mary", "theotokos"
  ]

classicsWords :: Array String
classicsWords =
  [ "homer", "iliad", "odyssey", "virgil", "aeneid", "plato", "aristotle", "cicero"
  , "seneca", "tacitus", "gibbon", "plutarch", "herodotus", "thucydides", "livy"
  , "caesar", "marcus", "aurelius", "epictetus", "boethius", "lucretius", "ovid"
  , "beowulf", "edda", "eddas", "novel", "poetry", "poem", "poems", "literature"
  , "literary", "fiction", "fantasy", "fairy", "macdonald", "phantastes", "lilith"
  , "chesterton", "classic", "classics", "philosophy", "philosopher", "greek"
  , "roman", "empire", "antiquity", "myth", "mythology", "tragedy", "epic"
  ]

classicalPages :: Array String
classicalPages =
  [ "iliad.html", "odyssey.html", "republic.html", "timaeus.html", "phaedo.html"
  , "ethics.html", "metaphysics.html", "herodotus.html", "thucydides.html"
  , "polybius.html", "livy1.html", "livy2.html", "livy3.html", "livy4.html"
  , "caesar.html", "sallust.html", "plutarch.html", "cicero.html", "cicero-div.html"
  , "lucretius.html", "aeneid.html", "metam.html", "seneca.html", "epictetus.html"
  , "marcus.html", "pliny.html", "lucian.html", "julian.html", "apuleius.html"
  , "boethius.html", "hesiod.html", "annals.html", "histories.html", "suetonius.html"
  , "ammianus.html", "burlat.html", "zosimus.html", "agricola.html", "eddas.html"
  , "beowulf.html", "frazer.html", "rigveda.html", "dio1.html", "dio2.html", "dio3.html"
  , "gibbon1.html", "gibbon2.html", "gibbon3.html", "gibbon4.html", "gibbon5.html"
  , "gibbon6.html", "gibbon7.html", "gibbon8.html", "gibbon9.html", "gibbon10.html"
  , "gibbon11.html", "gibbon12.html"
  ]

religiousShelves :: Array String
religiousShelves =
  [ "scripture", "creeds", "fathers", "schaff", "aquinas", "newman", "reformers"
  , "apologetics", "papers", "councils", "history", "secondtemple", "prayer"
  ]

religiousCats :: Array String
religiousCats =
  [ "theology", "rc", "eo", "lutheran", "anglican", "presbyterian", "prot" ]

countMatches :: Array String -> Array String -> Int
countMatches vocab toks =
  foldl (\acc t -> if A.elem t vocab then acc + 1 else acc) 0 toks

-- | Classify placement context into "politics", "religious", or "classics".
classifyContext :: AdContext -> String
classifyContext ctx =
  let
    p = cleanPageName ctx.page
    sh = S.toLower (S.trim ctx.shelf)
    cat = S.toLower (S.trim ctx.cat)
    surf = S.toLower (S.trim ctx.surface)
    toks = tokenize (ctx.text <> " " <> S.replaceAll (S.Pattern ".html") (S.Replacement "") p)
    polHits = countMatches politicsWords toks
    relHits = countMatches religiousWords toks
    clsHits = countMatches classicsWords toks
  in
    if p == "politics.html" then "politics"
    else if sh == "rome" || sh == "classics" || A.elem p classicalPages then
      if polHits >= 2 && polHits > clsHits then "politics" else "classics"
    else if A.elem sh religiousShelves then "religious"
    else if surf == "articles" || surf == "journal_index" || surf == "journal_article" then
      if polHits >= 2 && polHits > relHits then "politics" else "religious"
    else if A.elem cat religiousCats then
      if polHits >= 2 && polHits > relHits then "politics" else "religious"
    else if cat == "philosophy" || cat == "history" || cat == "indoeuropean" then
      if polHits >= 2 && polHits >= clsHits && polHits >= relHits then "politics"
      else if relHits > clsHits + 1 then "religious"
      else "classics"
    else if polHits > 0 && polHits >= relHits && polHits >= clsHits then "politics"
    else if relHits > 0 && relHits > clsHits then "religious"
    else "classics"

stopWords :: Array String
stopWords =
  [ "the", "and", "for", "with", "from", "that", "this", "into", "upon", "over"
  , "under", "about", "what", "when", "where", "which", "their", "there", "these"
  , "those", "have", "has", "had", "were", "been", "being", "some", "more", "most"
  , "only", "also", "very", "just", "than", "then", "them", "they", "your", "ours"
  , "book", "books", "edition", "press", "lerins", "volume", "volumes", "work", "works"
  ]

itemRelevance :: Array String -> String -> Int -> Int -> AdItem -> Number
itemRelevance ctxToks authorHint totalScheduled cutoff it =
  let
    meaningful = A.nub (A.filter (\w -> S.length w >= 4 && not (A.elem w stopWords)) ctxToks)
    itemToks = tokenize (it.title <> " " <> it.author <> " " <> it.collectionName <> " " <> it.description)
    overlap = foldl (\acc w -> if A.elem w itemToks then acc + 1 else acc) 0 meaningful
    auLow = S.toLower it.author
    authorHit =
      (authorHint /= "" && S.contains (S.Pattern authorHint) auLow)
      || A.any (\w -> S.length w >= 5 && S.contains (S.Pattern w) auLow) meaningful
    base = 100.0 + toNumber (min 5 overlap) * 45.0 + (if authorHit then 180.0 else 0.0)
    -- Gentle intra-tier schedule curve so earlier flagship releases lead even
    -- when every candidate in the pool sits inside the same schedule tier.
    rankBoost =
      if it.scheduleRank >= 0 && totalScheduled > 0 then
        let
          span = max 1 (if it.scheduleRank < cutoff then cutoff else totalScheduled)
          pos = min span (max 0 it.scheduleRank)
        in
          1.0 + (toNumber (span - pos) / toNumber span) * 0.35
      else
        1.0
  in
    base * rankBoost

-- | Weight a pool of candidate books so the top `topSchedulePct`% of the
-- | release schedule receives `topWeightPct`% of total impression probability
-- | whenever both schedule tiers have candidates in the pool (and preserves
-- | intra-tier relevance + schedule-order weighting in all cases).
weightPool :: AdsSettings -> Int -> AdContext -> Array AdItem -> Array WeightedItem
weightPool settings totalScheduled ctx pool =
  if A.null pool then []
  else
    let
      topPct = clampTopSchedulePct settings.topSchedulePct
      sharePct = clampTopWeightPct settings.topWeightPct
      cutoff = if totalScheduled > 0 then max 1 ((totalScheduled * topPct + 99) / 100) else 0
      ctxToks = tokenize (ctx.text <> " " <> ctx.page <> " " <> ctx.shelf <> " " <> ctx.cat)
      aHint = authorHintForPage ctx.page
      ownSlug = workSlugForPage ctx.page
      scored = map
        (\it ->
          { item: it
          , raw: itemRelevance ctxToks aHint totalScheduled cutoff it
          , topTier: isTopTierRank it.scheduleRank totalScheduled topPct
          , ownWork: ownSlug /= "" && it.slug == ownSlug
          })
        pool
      topItems = A.filter _.topTier scored
      restItems = A.filter (not <<< _.topTier) scored
      topSum = sum (map _.raw topItems)
      restSum = sum (map _.raw restItems)
      bothTiers = not (A.null topItems) && not (A.null restItems) && topSum > 0.0 && restSum > 0.0
      topTarget = toNumber sharePct
      restTarget = toNumber (100 - sharePct)
      totalRaw = topSum + restSum
    in
      map
        (\s ->
          let
            w =
              if bothTiers then
                if s.topTier then (s.raw / topSum) * topTarget
                else (s.raw / restSum) * restTarget
              else if totalRaw > 0.0 then
                (s.raw / totalRaw) * 100.0
              else
                100.0 / toNumber (A.length pool)
          in
            { item: s.item, weight: w, topTier: s.topTier, ownWork: s.ownWork })
        scored

-- | Deterministic 31-bit non-negative hash for seeded selection (FNV-1a style
-- | mixed with xorshift), so slots on a page pick stable, non-flickering ads.
hashSeed :: String -> Int
hashSeed s =
  let
    step h c =
      let
        x = xor h (fromEnum c)
        -- multiply-like avalanche via shifts & xors in 32-bit int space
        m = x + (x `shl` 1) + (x `shl` 4) + (x `shl` 7) + (x `shl` 8) + (x `shl` 24)
      in
        m .&. 2147483647
    h0 = foldl step 216613626 (toCharArray s)
    h1 = xor h0 (h0 `zshr` 13)
    h2 = (h1 + (h1 `shl` 5) + (h1 `shl` 11)) .&. 2147483647
  in
    xor h2 (h2 `zshr` 15) .&. 2147483647

pickWeighted :: Int -> Array WeightedItem -> Maybe WeightedItem
pickWeighted seed weighted =
  case A.head weighted of
    Nothing -> Nothing
    Just first ->
      let
        total = sum (map _.weight weighted)
        u = (toNumber (seed .&. 1048575) / 1048576.0) * total
        walk rem idx =
          case A.index weighted idx of
            Nothing -> A.last weighted
            Just cur ->
              if rem <= cur.weight || idx + 1 >= A.length weighted then Just cur
              else walk (rem - cur.weight) (idx + 1)
      in
        if total <= 0.0 then Just first else walk u 0

-- | Select the best released Lérins Press book for a placement context.
-- |   1. Refuses disabled settings, the admin back room, and empty catalogues.
-- |   2. On a Library or article page whose own exact Lérins Press edition is
-- |      already released (and not excluded), selects that exact edition.
-- |   3. Otherwise classifies the context into "politics" / "religious" /
-- |      "classics", walks its fallback chain for non-excluded released books
-- |      (allowing repeats only if `excludeSlugs` exhausted the whole catalogue),
-- |      applies the top-schedule-window Pareto weighting + relevance scoring,
-- |      and picks deterministically from `seed`.
pickAd :: AdsSettings -> Int -> Array AdItem -> Array String -> Int -> AdContext -> Maybe AdPick
pickAd settings totalScheduled items excludeSlugs seed ctx =
  if not (surfaceEnabled settings ctx.surface) then Nothing
  else if S.toLower (S.trim ctx.cat) == "adminsonly" then Nothing
  else if A.null items then Nothing
  else
    let
      freshItems =
        let f = A.filter (\it -> not (A.elem it.slug excludeSlugs)) items
        in if A.null f then items else f
      ownSlug = workSlugForPage ctx.page
      directHit =
        if ownSlug == "" then Nothing
        else A.find (\it -> it.slug == ownSlug) freshItems
    in
      case directHit of
        Just own ->
          Just
            { item: own
            , bucket: bucketForCollection own.collection
            , ownWork: true
            , topTier: isTopTierRank own.scheduleRank totalScheduled settings.topSchedulePct
            , weight: 100.0
            }
        Nothing ->
          let
            primary = classifyContext ctx
            chain = fallbackChain primary
            poolFor b = A.filter (\it -> bucketForCollection it.collection == b) freshItems
            chosenBucket = fromMaybe primary (A.find (\b -> not (A.null (poolFor b))) chain)
            chosenPool =
              let p = poolFor chosenBucket
              in if A.null p then freshItems else p
            weighted = weightPool settings totalScheduled ctx chosenPool
          in
            case pickWeighted (if seed < 0 then -seed else seed) weighted of
              Nothing -> Nothing
              Just w ->
                Just
                  { item: w.item
                  , bucket: chosenBucket
                  , ownWork: w.ownWork
                  , topTier: w.topTier
                  , weight: w.weight
                  }
