# americanpaperbacks.com (2026-12-20): the America and Schoolhouse storefront, a second domain on the
# one `lerins-press` worker (press/src/worker.ts picks the view by the host). Bought at Cloudflare
# Registrar, which made the zone, so the zone is imported. The worker's routes are wrangler's
# (press/wrangler.jsonc); a route needs a proxied record under it, as `press` does in dns.tf.

data "cloudflare_zone" "american_paperbacks" {
  filter = {
    name = "americanpaperbacks.com"
  }
}

import {
  to = cloudflare_zone.american_paperbacks
  id = data.cloudflare_zone.american_paperbacks.zone_id
}

resource "cloudflare_zone" "american_paperbacks" {
  account = {
    id = var.account_id
  }
  name = "americanpaperbacks.com"
  type = "full"

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_zone_setting" "american_paperbacks_https" {
  setting_id = "always_use_https"
  value      = "on"
  zone_id    = cloudflare_zone.american_paperbacks.id
}

resource "cloudflare_dns_record" "american_paperbacks" {
  for_each = toset(["americanpaperbacks.com", "www.americanpaperbacks.com"])
  comment  = "American Paperbacks: the lerins-press worker's route (press/wrangler.jsonc)"
  content  = "100::"
  name     = each.value
  proxied  = true
  ttl      = 1
  type     = "AAAA"
  zone_id  = cloudflare_zone.american_paperbacks.id
}

data "cloudflare_dns_record" "american_paperbacks_google_verification" {
  zone_id = data.cloudflare_zone.american_paperbacks.zone_id
  filter = {
    type = "TXT"
    content = {
      contains = "google-site-verification="
    }
  }
}

import {
  to = cloudflare_dns_record.american_paperbacks_google_verification
  id = "${data.cloudflare_zone.american_paperbacks.zone_id}/${data.cloudflare_dns_record.american_paperbacks_google_verification.id}"
}

resource "cloudflare_dns_record" "american_paperbacks_google_verification" {
  content = "\"google-site-verification=GkE3BhYS4Ng0ESKuc6k5ABIbj40XbHp1A8CYggngiPQ\""
  name    = "americanpaperbacks.com"
  proxied = false
  ttl     = 3600
  type    = "TXT"
  zone_id = cloudflare_zone.american_paperbacks.id
}

# The same bot settings as the main zone (zone.tf): AI crawlers are welcome, and the whole object is
# sent because the API replaces it whole.
resource "cloudflare_bot_management" "american_paperbacks" {
  ai_bots_protection      = "disabled"
  content_bots_protection = "disabled"
  crawler_protection      = "disabled"
  enable_js               = true
  fight_mode              = true
  is_robots_txt_managed   = false
  zone_id                 = cloudflare_zone.american_paperbacks.id
}
