# lerinspress.com (2026-12-21): Lérins Press's own domain, a third host on the one `lerins-press` worker
# (press/src/worker.ts), in the place press.merecatholicity.com had. That host stays declared (dns.tf
# `press`): it is printed in the books, so it answers for good. Bought at Cloudflare Registrar, which
# made the zone, so the zone is imported. The worker's routes are wrangler's (press/wrangler.jsonc),
# and a route needs a proxied record under it.

data "cloudflare_zone" "lerins_press" {
  filter = {
    name = "lerinspress.com"
  }
}

import {
  to = cloudflare_zone.lerins_press
  id = data.cloudflare_zone.lerins_press.zone_id
}

resource "cloudflare_zone" "lerins_press" {
  account = {
    id = var.account_id
  }
  name = "lerinspress.com"
  type = "full"

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_zone_setting" "lerins_press_https" {
  setting_id = "always_use_https"
  value      = "on"
  zone_id    = cloudflare_zone.lerins_press.id
}

resource "cloudflare_dns_record" "lerins_press" {
  for_each = toset(["lerinspress.com", "www.lerinspress.com"])
  comment  = "Lérins Press: the lerins-press worker's route (press/wrangler.jsonc)"
  content  = "100::"
  name     = each.value
  proxied  = true
  ttl      = 1
  type     = "AAAA"
  zone_id  = cloudflare_zone.lerins_press.id
}

data "cloudflare_dns_record" "lerins_press_google_verification" {
  zone_id = data.cloudflare_zone.lerins_press.zone_id
  filter = {
    type = "TXT"
    content = {
      contains = "google-site-verification="
    }
  }
}

import {
  to = cloudflare_dns_record.lerins_press_google_verification
  id = "${data.cloudflare_zone.lerins_press.zone_id}/${data.cloudflare_dns_record.lerins_press_google_verification.id}"
}

resource "cloudflare_dns_record" "lerins_press_google_verification" {
  content = "\"google-site-verification=yquemunccTWJwRmtvH6oeJcJiTtp0aDAdbCG0nIzK0A\""
  name    = "lerinspress.com"
  proxied = false
  ttl     = 3600
  type    = "TXT"
  zone_id = cloudflare_zone.lerins_press.id
}

# The same bot settings as the main zone (zone.tf): AI crawlers are welcome, and the whole object is
# sent because the API replaces it whole.
resource "cloudflare_bot_management" "lerins_press" {
  ai_bots_protection      = "disabled"
  content_bots_protection = "disabled"
  crawler_protection      = "disabled"
  enable_js               = true
  fight_mode              = true
  is_robots_txt_managed   = false
  zone_id                 = cloudflare_zone.lerins_press.id
}
