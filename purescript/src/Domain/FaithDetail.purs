-- | A member's faith declaration drilldown: the 9-tradition schema with
-- | optional branches, particular churches/jurisdictions, catholicity question,
-- | confessional standards, Book of Common Prayer usage, normalization,
-- | hydration from stored `profiles.faith` + `faith_detail`, and profile card
-- | view. Kept apart from Domain.Faith so the app's cold open never pulls
-- | Array/String/CodePoints stdlib modules (tests/js/bundle_budget).
module Domain.FaithDetail
  ( Option
  , BranchSchema
  , TraditionSchema
  , ConfAnswer
  , FaithRaw
  , NormalizedFaith
  , ProfileFaithView
  , noteMaxLen
  , faithSchema
  , emptyRaw
  , normalize
  , seedFromCode
  , hydrate
  , profileView
  ) where

import Prelude
import Data.Array as Array
import Data.Maybe (Maybe(..), fromMaybe)
import Data.String (Pattern(..), joinWith, split, stripSuffix, trim)
import Data.String.CodePoints as CP
import Domain.Faith (isValidCode, labelForCode)

type Option = { code :: String, label :: String, hint :: String }

type BranchSchema =
  { code :: String
  , label :: String
  , subLabel :: String
  , subs :: Array Option
  }

type TraditionSchema =
  { code :: String
  , label :: String
  , branches :: Array BranchSchema
  , subLabel :: String
  , subs :: Array Option
  , catholicQuestion :: String
  , confessions :: Array Option
  , bcpOptions :: Array Option
  , hasNote :: Boolean
  }

type ConfAnswer = { code :: String, answer :: String }

type FaithRaw =
  { tradition :: String
  , branch :: String
  , sub :: String
  , catholic :: String
  , confessions :: Array ConfAnswer
  , bcp :: String
  , note :: String
  }

type NormalizedFaith =
  { ok :: Boolean
  , code :: String
  , detail :: FaithRaw
  , hasDetail :: Boolean
  }

type ProfileFaithView =
  { headline :: String
  , subline :: String
  , note :: String
  }

noteMaxLen :: Int
noteMaxLen = 280

opt :: String -> String -> Option
opt code label = { code, label, hint: "" }

emptyTradition :: String -> String -> TraditionSchema
emptyTradition code label =
  { code
  , label
  , branches: []
  , subLabel: ""
  , subs: []
  , catholicQuestion: ""
  , confessions: []
  , bcpOptions: []
  , hasNote: true
  }

faithSchema :: Array TraditionSchema
faithSchema =
  [ emptyTradition "assyrian" "Assyrian (Church of the East)"
  , (emptyTradition "oriental-orthodox" "Oriental Orthodox")
      { subLabel = "Church (optional)"
      , subs =
          [ opt "coptic" "Coptic"
          , opt "armenian" "Armenian"
          , opt "syriac" "Syriac"
          , opt "ethiopian" "Ethiopian"
          , opt "eritrean" "Eritrean"
          , opt "malankara" "Malankara"
          ]
      }
  , (emptyTradition "eastern-orthodox" "Eastern Orthodox")
      { subLabel = "Jurisdiction (optional)"
      , subs =
          [ opt "greek" "Greek"
          , opt "russian" "Russian"
          , opt "serbian" "Serbian"
          , opt "romanian" "Romanian"
          , opt "antiochian" "Antiochian"
          , opt "georgian" "Georgian"
          , opt "bulgarian" "Bulgarian"
          ]
      }
  , (emptyTradition "catholic" "Catholic")
      { branches =
          [ { code: "rome"
            , label: "Rome (Roman & Eastern Catholic)"
            , subLabel: "Rite / Particular Church (optional)"
            , subs:
                [ opt "latin" "Latin"
                , { code: "latin-trad", label: "Traditional Latin Rite", hint: "e.g. FSSP, SSPX" }
                , opt "maronite" "Maronite"
                , opt "melkite" "Melkite"
                , opt "ukrainian" "Ukrainian"
                , opt "chaldean" "Chaldean"
                ]
            }
          , { code: "old"
            , label: "Old Catholic"
            , subLabel: "Church (optional)"
            , subs:
                [ opt "scranton" "Union of Scranton"
                , opt "pncc" "Polish National Catholic Church"
                , opt "nordic" "Nordic Catholic Church"
                , opt "ncc-coi" "Old Catholic Church in Italy (NCC-COI)"
                ]
            }
          ]
      }
  , (emptyTradition "lutheran" "Lutheran")
      { catholicQuestion = "Evangelical Catholic?"
      , confessions =
          [ opt "concord" "Book of Concord (1580)"
          , opt "augsburg" "Unaltered Augsburg Confession (1530)"
          , opt "catechisms" "Small & Large Catechisms"
          ]
      }
  , (emptyTradition "anglican" "Anglican")
      { catholicQuestion = "Anglo-Catholic?"
      , confessions =
          [ opt "articles39" "39 Articles"
          ]
      , bcpOptions =
          [ opt "1549" "1549"
          , opt "1662" "1662"
          , opt "1928" "1928"
          , opt "1979" "1979"
          , opt "2019" "2019"
          , opt "none" "None of the above"
          ]
      }
  , (emptyTradition "reformed" "Reformed")
      { catholicQuestion = "Reformed Catholic?"
      , confessions =
          [ opt "tfu" "Three Forms of Unity"
          , opt "westminster" "Westminster Confession"
          , opt "lbc1689" "1689 London Baptist Confession"
          ]
      }
  , (emptyTradition "christian" "Christian (just Christian / unsure)")
      { catholicQuestion = "Nicene Creed?"
      }
  , (emptyTradition "seeking" "Seeker")
      { hasNote = false
      }
  ]

emptyRaw :: FaithRaw
emptyRaw =
  { tradition: ""
  , branch: ""
  , sub: ""
  , catholic: ""
  , confessions: []
  , bcp: ""
  , note: ""
  }

findTradition :: String -> Maybe TraditionSchema
findTradition code = Array.find (\t -> t.code == code) faithSchema

findBranch :: String -> TraditionSchema -> Maybe BranchSchema
findBranch code schema = Array.find (\b -> b.code == code) schema.branches

findOption :: String -> Array Option -> Maybe Option
findOption code opts = Array.find (\o -> o.code == code) opts

validYesNo :: String -> String
validYesNo raw = case trim raw of
  "yes" -> "yes"
  "no" -> "no"
  _ -> ""

deriveCode :: FaithRaw -> String
deriveCode d = case d.tradition of
  "oriental-orthodox" ->
    if d.sub /= "" then "oriental-orthodox:" <> d.sub else "oriental-orthodox"
  "eastern-orthodox" ->
    if d.sub /= "" then "eastern-orthodox:" <> d.sub else "eastern-orthodox"
  "catholic" ->
    if d.branch == "" then "catholic"
    else if d.sub == "" then "catholic:" <> d.branch
    else "catholic:" <> d.branch <> ":" <> d.sub
  "lutheran" ->
    if d.catholic == "yes" then "lutheran:ev-catholic" else "lutheran"
  "anglican" ->
    if d.catholic == "yes" then "anglican:anglo-catholic" else "anglican"
  "reformed" ->
    if d.catholic == "yes" then "reformed:ref-catholic" else "reformed"
  "christian" ->
    if d.catholic == "yes" then "christian:nicene" else "christian"
  other -> other

-- | Validate and normalize a raw faith declaration against `faithSchema`,
-- | stripping any fields that do not belong to the chosen tradition/branch.
normalize :: FaithRaw -> NormalizedFaith
normalize raw = case findTradition (trim raw.tradition) of
  Nothing ->
    { ok: false, code: "", detail: emptyRaw, hasDetail: false }
  Just schema ->
    let
      branchSchema = findBranch (trim raw.branch) schema
      branch = case branchSchema of
        Just b -> b.code
        Nothing -> ""
      subOpts =
        if not (Array.null schema.branches) then
          case branchSchema of
            Just b -> b.subs
            Nothing -> []
        else
          schema.subs
      sub = case findOption (trim raw.sub) subOpts of
        Just o -> o.code
        Nothing -> ""
      catholic =
        if schema.catholicQuestion /= "" then validYesNo raw.catholic
        else ""
      confessions = Array.mapMaybe (pickConfession raw.confessions) schema.confessions
      bcp = case findOption (trim raw.bcp) schema.bcpOptions of
        Just o -> o.code
        Nothing -> ""
      note =
        if schema.hasNote then CP.take noteMaxLen (trim raw.note)
        else ""
      detail =
        { tradition: schema.code
        , branch
        , sub
        , catholic
        , confessions
        , bcp
        , note
        }
      hasDetail =
        branch /= ""
          || sub /= ""
          || catholic /= ""
          || not (Array.null confessions)
          || bcp /= ""
          || note /= ""
    in
      { ok: true
      , code: deriveCode detail
      , detail
      , hasDetail
      }

pickConfession :: Array ConfAnswer -> Option -> Maybe ConfAnswer
pickConfession rawConfs optSchema =
  let
    matches = Array.mapMaybe
      (\c ->
        if trim c.code == optSchema.code then
          let ans = validYesNo c.answer
          in if ans /= "" then Just { code: optSchema.code, answer: ans } else Nothing
        else Nothing
      )
      rawConfs
  in
    Array.last matches

-- | Reverse any valid derived code back into its `FaithRaw` seed.
-- | Invalid or legacy codes (like `"nicene"`, `"indo-european"`, `"seeker"`) yield `emptyRaw`.
seedFromCode :: String -> FaithRaw
seedFromCode code =
  if not (isValidCode code) then emptyRaw
  else case split (Pattern ":") code of
    [ "assyrian" ] -> emptyRaw { tradition = "assyrian" }
    [ "oriental-orthodox" ] -> emptyRaw { tradition = "oriental-orthodox" }
    [ "oriental-orthodox", sub ] -> emptyRaw { tradition = "oriental-orthodox", sub = sub }
    [ "eastern-orthodox" ] -> emptyRaw { tradition = "eastern-orthodox" }
    [ "eastern-orthodox", sub ] -> emptyRaw { tradition = "eastern-orthodox", sub = sub }
    [ "catholic" ] -> emptyRaw { tradition = "catholic" }
    [ "catholic", branch ] -> emptyRaw { tradition = "catholic", branch = branch }
    [ "catholic", branch, sub ] -> emptyRaw { tradition = "catholic", branch = branch, sub = sub }
    [ "lutheran" ] -> emptyRaw { tradition = "lutheran" }
    [ "lutheran", "ev-catholic" ] -> emptyRaw { tradition = "lutheran", catholic = "yes" }
    [ "anglican" ] -> emptyRaw { tradition = "anglican" }
    [ "anglican", "anglo-catholic" ] -> emptyRaw { tradition = "anglican", catholic = "yes" }
    [ "reformed" ] -> emptyRaw { tradition = "reformed" }
    [ "reformed", "ref-catholic" ] -> emptyRaw { tradition = "reformed", catholic = "yes" }
    [ "christian" ] -> emptyRaw { tradition = "christian" }
    [ "christian", "nicene" ] -> emptyRaw { tradition = "christian", catholic = "yes" }
    [ "seeking" ] -> emptyRaw { tradition = "seeking" }
    _ -> emptyRaw

-- | Hydrate a `FaithRaw` from stored `code` and optional `detail` JSON.
hydrate :: String -> Maybe FaithRaw -> FaithRaw
hydrate code = case _ of
  Just d ->
    let n = normalize d
    in if n.ok then n.detail else seedFromCode code
  Nothing -> seedFromCode code

profileHeadline :: TraditionSchema -> NormalizedFaith -> String
profileHeadline schema n =
  if schema.code == "catholic" then
    case findBranch n.detail.branch schema of
      Nothing -> fromMaybe schema.label (labelForCode n.code)
      Just b ->
        let
          branchLabel = case b.code of
            "rome" -> "Roman Catholic"
            "old" -> "Old Catholic"
            _ -> b.label
        in
          case findOption n.detail.sub b.subs of
            Just s -> branchLabel <> " · " <> s.label
            Nothing -> branchLabel
  else
    fromMaybe n.detail.tradition (labelForCode n.code)

-- | Render the full profile-card view (`headline`, `subline`, `note`).
profileView :: String -> Maybe FaithRaw -> ProfileFaithView
profileView code maybeDetail =
  let
    raw = hydrate code maybeDetail
    n = normalize raw
  in
    if not n.ok then
      case labelForCode code of
        Just lbl -> { headline: lbl, subline: "", note: "" }
        Nothing -> { headline: "", subline: "", note: "" }
    else
      case findTradition n.detail.tradition of
        Nothing -> { headline: "", subline: "", note: "" }
        Just schema ->
          let
            catholicSeg =
              if n.detail.catholic == "no" && schema.catholicQuestion /= "" then
                let q = fromMaybe schema.catholicQuestion (stripSuffix (Pattern "?") schema.catholicQuestion)
                in [ q <> ": No" ]
              else []
            confSegs = Array.mapMaybe
              (\c -> case findOption c.code schema.confessions of
                Just o -> Just (o.label <> ": " <> if c.answer == "yes" then "Yes" else "No")
                Nothing -> Nothing
              )
              n.detail.confessions
            bcpSeg =
              if n.detail.bcp /= "" then
                case findOption n.detail.bcp schema.bcpOptions of
                  Just o -> [ "Book of Common Prayer: " <> o.label ]
                  Nothing -> []
              else []
            subline = joinWith " · " (catholicSeg <> confSegs <> bcpSeg)
          in
            { headline: profileHeadline schema n
            , subline
            , note: n.detail.note
            }
