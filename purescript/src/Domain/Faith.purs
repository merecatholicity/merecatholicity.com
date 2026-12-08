-- | A member's faith declaration (cold-open core): the 9-tradition list and
-- | compact badge code ↔ label map. Kept free of Array/String stdlib imports
-- | so app/core.ts never pulls them into the cold-open bundle.
-- | The full drilldown schema, normalization, hydration, and profile card view
-- | live in Domain.FaithDetail (loaded lazily on the client and in the worker).
-- | Legacy `"nicene"`, `"indo-european"`, and `"seeker"` codes are intentionally
-- | absent so existing members show nothing until they choose a new tradition.
module Domain.Faith
  ( faithList
  , labelForCode
  , isValidCode
  ) where

import Prelude
import Data.Maybe (Maybe(..))

oo0 :: String
oo0 = "Oriental Orthodox"

eo0 :: String
eo0 = "Eastern Orthodox"

rc0 :: String
rc0 = "Roman Catholic"

oc0 :: String
oc0 = "Old Catholic"

-- | Ordered top-level traditions for the radio/select chooser.
faithList :: Array { code :: String, label :: String }
faithList =
  [ { code: "assyrian", label: "Assyrian (Church of the East)" }
  , { code: "oriental-orthodox", label: oo0 }
  , { code: "eastern-orthodox", label: eo0 }
  , { code: "catholic", label: "Catholic" }
  , { code: "lutheran", label: "Lutheran" }
  , { code: "anglican", label: "Anglican" }
  , { code: "reformed", label: "Reformed" }
  , { code: "christian", label: "Christian (just Christian / unsure)" }
  , { code: "seeking", label: "Seeker" }
  ]

j :: String -> Maybe String
j = Just

oo :: String -> Maybe String
oo s = Just (oo0 <> " · " <> s)

eo :: String -> Maybe String
eo s = Just (eo0 <> " · " <> s)

rc :: String -> Maybe String
rc s = Just (rc0 <> " · " <> s)

oc :: String -> Maybe String
oc s = Just (oc0 <> " · " <> s)

-- | Compact post-header badge label for a stored code, or Nothing if unknown
-- | (including legacy `"nicene"`, `"indo-european"`, and `"seeker"`).
labelForCode :: String -> Maybe String
labelForCode = case _ of
  "assyrian" -> j "Assyrian (Church of the East)"
  "oriental-orthodox" -> j oo0
  "oriental-orthodox:coptic" -> oo "Coptic"
  "oriental-orthodox:armenian" -> oo "Armenian"
  "oriental-orthodox:syriac" -> oo "Syriac"
  "oriental-orthodox:ethiopian" -> oo "Ethiopian"
  "oriental-orthodox:eritrean" -> oo "Eritrean"
  "oriental-orthodox:malankara" -> oo "Malankara"
  "eastern-orthodox" -> j eo0
  "eastern-orthodox:greek" -> eo "Greek"
  "eastern-orthodox:russian" -> eo "Russian"
  "eastern-orthodox:serbian" -> eo "Serbian"
  "eastern-orthodox:romanian" -> eo "Romanian"
  "eastern-orthodox:antiochian" -> eo "Antiochian"
  "eastern-orthodox:georgian" -> eo "Georgian"
  "eastern-orthodox:bulgarian" -> eo "Bulgarian"
  "catholic" -> j "Catholic"
  "catholic:rome" -> j rc0
  "catholic:rome:latin" -> rc "Latin"
  "catholic:rome:latin-trad" -> rc "Traditional Latin"
  "catholic:rome:maronite" -> rc "Maronite"
  "catholic:rome:melkite" -> rc "Melkite"
  "catholic:rome:ukrainian" -> rc "Ukrainian"
  "catholic:rome:chaldean" -> rc "Chaldean"
  "catholic:old" -> j oc0
  "catholic:old:scranton" -> oc "Union of Scranton"
  "catholic:old:pncc" -> oc "PNCC"
  "catholic:old:nordic" -> oc "Nordic Catholic"
  "catholic:old:ncc-coi" -> oc "NCC-COI"
  "lutheran" -> j "Lutheran"
  "lutheran:ev-catholic" -> j "Lutheran · Evangelical Catholic"
  "anglican" -> j "Anglican"
  "anglican:anglo-catholic" -> j "Anglican · Anglo-Catholic"
  "reformed" -> j "Reformed"
  "reformed:ref-catholic" -> j "Reformed · Reformed Catholic"
  "christian" -> j "Christian"
  "christian:nicene" -> j "Nicene Christian"
  "seeking" -> j "Seeker"
  _ -> Nothing

isValidCode :: String -> Boolean
isValidCode c = case labelForCode c of
  Just _ -> true
  _ -> false
