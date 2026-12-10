-- | OpenGraph link-preview rules shared by the worker and the browser client
-- | (2026-12-10).
-- |
-- | Four security and UX invariants live here, single-sourced:
-- |  1. SSRF & URL gate (`validateFetchUrl`): only `http`/`https` on default
-- |     ports (80 / 443), a real public DNS hostname with a valid TLD (rejecting
-- |     all IPv4/IPv6 literals, userinfo, `localhost`, internal suffixes, and
-- |     our own `/api/`, `/away.html`, `/turnstile.html`, `/admin.html`, and
-- |     `/merecat-ai.html` doors). Every redirect hop is re-checked through the
-- |     same function.
-- |  2. Surface extraction (`extractFirstUrl`): at most ONE preview per post,
-- |     comment, or DM — the first unquoted (`>` blockquotes skipped so quote
-- |     replies never duplicate cards), non-Scripture (`kjv.html#…` and
-- |     `douay-rheims.html#…` already carry verse hover) HTTP/HTTPS URL.
-- |  3. Metadata sanitization (`sanitizeMeta`): strips control and Unicode
-- |     bidi-override/isolate code points, folds whitespace, clamps code-point
-- |     lengths, and derives `domain` strictly from the shared URL's actual host
-- |     (never from an attacker's `<meta property="og:url">`).
-- |  4. E2E DM recipient safety (`isSafeInlineThumb`): a DM preview sealed
-- |     inside `E3.` ciphertext may carry only an inline raster `data:image/…`
-- |     thumbnail (`<= dmThumbMaxChars`), never a network URL — so decrypting a
-- |     DM triggers zero network requests on the recipient's device.
module Domain.Og
  ( maxUrlLen
  , maxTitleLen
  , maxDescLen
  , maxSiteLen
  , maxBatch
  , maxColdPerCall
  , maxRedirects
  , maxHtmlBytes
  , maxImgBytes
  , minImgDim
  , cacheTtlSecs
  , negTtlSecs
  , pruneAgeSecs
  , dmThumbMaxChars
  , UrlCheck
  , validateFetchUrl
  , isScriptureUrl
  , extractFirstUrl
  , CleanMeta
  , sanitizeMeta
  , isSafeInlineThumb
  ) where

import Prelude

import Data.Array as A
import Data.Array.NonEmpty as NEA
import Data.Maybe (Maybe(..), fromMaybe, maybe)
import Data.String (Pattern(..), contains, indexOf, joinWith, split, toLower, trim)
import Data.String.CodePoints as CP
import Data.String.CodeUnits as CU
import Data.String.Regex (Regex, match, replace, test)
import Data.String.Regex.Flags (global, ignoreCase, noFlags)
import Data.String.Regex.Unsafe (unsafeRegex)
import Domain.Links as Links

maxUrlLen :: Int
maxUrlLen = 2048

maxTitleLen :: Int
maxTitleLen = 140

maxDescLen :: Int
maxDescLen = 240

maxSiteLen :: Int
maxSiteLen = 60

maxBatch :: Int
maxBatch = 5

maxColdPerCall :: Int
maxColdPerCall = 2

maxRedirects :: Int
maxRedirects = 3

maxHtmlBytes :: Int
maxHtmlBytes = 65536

maxImgBytes :: Int
maxImgBytes = 2097152

minImgDim :: Int
minImgDim = 32

cacheTtlSecs :: Int
cacheTtlSecs = 86400

negTtlSecs :: Int
negTtlSecs = 3600

pruneAgeSecs :: Int
pruneAgeSecs = 604800

dmThumbMaxChars :: Int
dmThumbMaxChars = 12000

type UrlCheck =
  { ok :: Boolean
  , url :: String
  , host :: String
  , path :: String
  , ownHost :: Boolean
  , error :: String
  }

badCheck :: String -> UrlCheck
badCheck err = { ok: false, url: "", host: "", path: "", ownHost: false, error: err }

badUrlCharsRe :: Regex
badUrlCharsRe = unsafeRegex "[\\x00-\\x20\\x7f<>\"'\\\\]" noFlags

labelRe :: Regex
labelRe = unsafeRegex "^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$" noFlags

tldRe :: Regex
tldRe = unsafeRegex "^(?:[a-z]{2,24}|xn--[a-z0-9-]{2,59})$" noFlags

reservedTlds :: Array String
reservedTlds = [ "localhost", "local", "internal", "home", "lan", "arpa", "onion", "invalid" ]

firstSepIndex :: String -> Array String -> Maybe Int
firstSepIndex s seps =
  A.foldl pick Nothing (A.mapMaybe (\p -> indexOf (Pattern p) s) seps)
  where
  pick Nothing i = Just i
  pick (Just a) i = Just (if i < a then i else a)

stripTrailingDots :: String -> String
stripTrailingDots h =
  if CU.takeRight 1 h == "." then stripTrailingDots (CU.dropRight 1 h) else h

isOwnInternalPath :: String -> Boolean
isOwnInternalPath p0 =
  let p = toLower p0
  in
    p == "/api"
      || CU.take 5 p == "/api/"
      || p == "/away.html"
      || p == "/turnstile.html"
      || p == "/admin.html"
      || p == "/merecat-ai.html"

-- | Validate and canonicalize an HTTP/HTTPS URL for server-side OG fetching.
validateFetchUrl :: String -> UrlCheck
validateFetchUrl raw0 =
  let raw = trim raw0
  in
    if raw == "" then badCheck "empty"
    else if CU.length raw > maxUrlLen then badCheck "too_long"
    else if test badUrlCharsRe raw then badCheck "bad_chars"
    else
      let low8 = toLower (CU.take 8 raw)
          low7 = CU.take 7 low8
      in
        if low8 == "https://" then checkAuthority "https" "443" (CU.drop 8 raw)
        else if low7 == "http://" then checkAuthority "http" "80" (CU.drop 7 raw)
        else badCheck "bad_scheme"

checkAuthority :: String -> String -> String -> UrlCheck
checkAuthority scheme defPort rest =
  let splitAt = firstSepIndex rest [ "/", "?", "#" ]
      auth = maybe rest (\i -> CU.take i rest) splitAt
      rawTail = maybe "/" (\i -> CU.drop i rest) splitAt
      tail = if CU.take 1 rawTail == "/" then rawTail else "/" <> rawTail
      pathEnd = firstSepIndex tail [ "?", "#" ]
      pathOnly = maybe tail (\i -> CU.take i tail) pathEnd
  in
    if auth == "" then badCheck "bad_host"
    else if contains (Pattern "@") auth then badCheck "userinfo"
    else if contains (Pattern "[") auth || contains (Pattern "]") auth then badCheck "ip_literal"
    else
      case split (Pattern ":") auth of
        [ h0 ] -> checkHost scheme tail pathOnly h0
        [ h0, p ] ->
          if p == "" || p == defPort then checkHost scheme tail pathOnly h0
          else badCheck "bad_port"
        _ -> badCheck "bad_port"

checkHost :: String -> String -> String -> String -> UrlCheck
checkHost scheme tail pathOnly host0 =
  let hadLeadingDot = CU.take 1 host0 == "."
      host = toLower (stripTrailingDots host0)
      labels = split (Pattern ".") host
      tld = fromMaybe "" (A.last labels)
  in
    if hadLeadingDot || host == "" || CU.length host > 253 then badCheck "bad_host"
    else if host == "localhost" then badCheck "reserved_host"
    else if A.length labels < 2 then badCheck "bad_host"
    else if not (A.all (test labelRe) labels) then badCheck "bad_host"
    else if not (test tldRe tld) then badCheck "ip_or_bad_tld"
    else if A.elem tld reservedTlds then badCheck "reserved_host"
    else
      let canonical = scheme <> "://" <> host <> tail
          own = Links.isOwnHost canonical
      in
        if own && isOwnInternalPath pathOnly then badCheck "own_internal"
        else { ok: true, url: canonical, host, path: pathOnly, ownHost: own, error: "" }

scriptureAnchorRe :: Regex
scriptureAnchorRe = unsafeRegex "(?:^|\\/)(?:kjv|douay-rheims)\\.html#[a-z0-9-]+-\\d+-\\d+$" ignoreCase

-- | True when a URL points to a specific verse in our KJV or Douay-Rheims
-- | reader (which already renders inline `.scripture-tip` verse hover).
isScriptureUrl :: String -> Boolean
isScriptureUrl u =
  let t = trim u
  in
    test scriptureAnchorRe t
      && (not (test schemePrefixRe t) || Links.isOwnSite t)
  where
  schemePrefixRe = unsafeRegex "^[a-z][a-z0-9+.-]*:" ignoreCase

quoteLineRe :: Regex
quoteLineRe = unsafeRegex "^\\s*>" noFlags

linkTokenRe :: Regex
linkTokenRe = unsafeRegex "\\[[^\\]\\n]+\\]\\(https?:\\/\\/[^\\s<>\"')]+\\)|https?:\\/\\/[^\\s<>\"']+" (global <> ignoreCase)

matches :: Regex -> String -> Array String
matches re s = maybe [] (A.catMaybes <<< NEA.toArray) (match re s)

countChar :: String -> String -> Int
countChar ch s = A.length (split (Pattern ch) s) - 1

stripBarePunct :: String -> String
stripBarePunct u =
  let lastCh = CU.takeRight 1 u
  in
    if lastCh == "." || lastCh == "," || lastCh == ";" || lastCh == ":" || lastCh == "!" || lastCh == "?" then
      stripBarePunct (CU.dropRight 1 u)
    else if lastCh == ")" && countChar ")" u > countChar "(" u then
      stripBarePunct (CU.dropRight 1 u)
    else if lastCh == "]" && countChar "]" u > countChar "[" u then
      stripBarePunct (CU.dropRight 1 u)
    else u

tokenToRawUrl :: String -> String
tokenToRawUrl tok =
  if CU.take 1 tok == "[" then
    case indexOf (Pattern "](") tok of
      Just idx ->
        let inner = CU.drop (idx + 2) tok
        in if CU.takeRight 1 inner == ")" then CU.dropRight 1 inner else inner
      Nothing -> tok
  else
    stripBarePunct tok

-- | Extract the first valid, unquoted, non-Scripture HTTP/HTTPS URL from a
-- | markdown post/comment/DM body, or `""` when none should unfurl.
extractFirstUrl :: String -> String
extractFirstUrl body =
  let unquoted = joinWith "\n" (A.filter (not <<< test quoteLineRe) (split (Pattern "\n") body))
      candidates = map tokenToRawUrl (matches linkTokenRe unquoted)
  in firstValid candidates
  where
  firstValid arr = case A.uncons arr of
    Nothing -> ""
    Just { head: raw, tail: rest } ->
      if isScriptureUrl raw then firstValid rest
      else
        let v = validateFetchUrl raw
        in if v.ok then v.url else firstValid rest

type CleanMeta =
  { ok :: Boolean
  , url :: String
  , title :: String
  , description :: String
  , siteName :: String
  , domain :: String
  }

unsafeCharsRe :: Regex
unsafeCharsRe = unsafeRegex "[\\x00-\\x1f\\x7f-\\x9f\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]" global

wsRunsRe :: Regex
wsRunsRe = unsafeRegex "\\s+" global

cleanText :: Int -> String -> String
cleanText cap raw =
  let s = trim (replace wsRunsRe " " (replace unsafeCharsRe "" raw))
  in
    if CP.length s <= cap then s
    else trim (CP.take (cap - 1) s) <> "…"

displayDomain :: String -> String
displayDomain host =
  if CU.take 4 host == "www." && CU.length host > 4 then CU.drop 4 host else host

-- | Clean and clamp extracted OG metadata; derives `domain` from the actual URL.
sanitizeMeta :: { url :: String, title :: String, description :: String, siteName :: String } -> CleanMeta
sanitizeMeta r =
  let v = validateFetchUrl r.url
      title = cleanText maxTitleLen r.title
      description = cleanText maxDescLen r.description
      siteName = cleanText maxSiteLen r.siteName
      domain = if v.ok then displayDomain v.host else ""
  in
    if not v.ok || CP.length title < 2 then
      { ok: false, url: if v.ok then v.url else "", title: "", description: "", siteName: "", domain }
    else
      { ok: true, url: v.url, title, description, siteName, domain }

inlineThumbRe :: Regex
inlineThumbRe = unsafeRegex "^data:image\\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]{16,}={0,2}$" noFlags

-- | True only for a bounded inline raster `data:image/…` URI (for E2E DMs).
isSafeInlineThumb :: String -> Boolean
isSafeInlineThumb s =
  let n = CU.length s
  in n >= 40 && n <= dmThumbMaxChars && test inlineThumbRe s
