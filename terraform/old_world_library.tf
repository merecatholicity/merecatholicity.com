# oldworldlibrary.com (2026-12-29): Old World Library, a fourth host on the one `lerins-press`
# worker (press/src/worker.ts picks the view by the host). Bought at Cloudflare Registrar, which
# made the zone, so the zone is imported. The worker's routes are wrangler's (press/wrangler.jsonc);
# a route needs a proxied record under it, as `press` does in dns.tf.

data "cloudflare_zone" "old_world_library" {
  filter = {
    name = "oldworldlibrary.com"
  }
}

import {
  to = cloudflare_zone.old_world_library
  id = data.cloudflare_zone.old_world_library.zone_id
}

resource "cloudflare_zone" "old_world_library" {
  account = {
    id = var.account_id
  }
  name = "oldworldlibrary.com"
  type = "full"

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_zone_setting" "old_world_library_https" {
  setting_id = "always_use_https"
  value      = "on"
  zone_id    = cloudflare_zone.old_world_library.id
}

resource "cloudflare_dns_record" "old_world_library" {
  for_each = toset(["oldworldlibrary.com", "www.oldworldlibrary.com"])
  comment  = "Old World Library: the lerins-press worker's route (press/wrangler.jsonc)"
  content  = "100::"
  name     = each.value
  proxied  = true
  ttl      = 1
  type     = "AAAA"
  zone_id  = cloudflare_zone.old_world_library.id
}

data "cloudflare_dns_record" "old_world_library_google_verification" {
  zone_id = data.cloudflare_zone.old_world_library.zone_id
  filter = {
    type = "TXT"
    content = {
      contains = "google-site-verification="
    }
  }
}

import {
  to = cloudflare_dns_record.old_world_library_google_verification
  id = "${data.cloudflare_zone.old_world_library.zone_id}/${data.cloudflare_dns_record.old_world_library_google_verification.id}"
}

resource "cloudflare_dns_record" "old_world_library_google_verification" {
  content = "\"google-site-verification=Nq2lNlf8VF1uYaR1TPtOSpEGAMT1r-YGXhEAf4qmh3A\""
  name    = "oldworldlibrary.com"
  proxied = false
  ttl     = 3600
  type    = "TXT"
  zone_id = cloudflare_zone.old_world_library.id
}

# The same bot settings as the main zone (zone.tf): AI crawlers are welcome, and the whole object is
# sent because the API replaces it whole.
resource "cloudflare_bot_management" "old_world_library" {
  ai_bots_protection      = "disabled"
  content_bots_protection = "disabled"
  crawler_protection      = "disabled"
  enable_js               = true
  fight_mode              = true
  is_robots_txt_managed   = false
  zone_id                 = cloudflare_zone.old_world_library.id
}
