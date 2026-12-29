# All 20 records. The apex A/AAAA set and the www CNAME point at GitHub Pages;
# audio and files -> R2; contact-api is the worker custom-domain placeholder;
# press is the Lérins Press worker's route host; the MX/SPF/DMARC/DKIM set
# belongs to Email Routing; google_verification is Google Search Console.

resource "cloudflare_dns_record" "pages_aaaa_8001" {
  comment         = null
  content         = "2606:50c0:8001::153"
  data            = null
  name            = "merecatholicity.com"
  priority        = null
  private_routing = null
  proxied         = true
  settings = {
  }
  tags    = []
  ttl     = 1
  type    = "AAAA"
  zone_id = var.zone_id
}

resource "cloudflare_dns_record" "mx_route3" {
  comment         = null
  content         = "route3.mx.cloudflare.net"
  data            = null
  name            = "merecatholicity.com"
  priority        = 27
  private_routing = null
  proxied         = false
  settings = {
  }
  tags    = []
  ttl     = 1
  type    = "MX"
  zone_id = var.zone_id
}

resource "cloudflare_dns_record" "www" {
  comment         = null
  content         = "merecatholicity.github.io"
  data            = null
  name            = "www.merecatholicity.com"
  priority        = null
  private_routing = null
  proxied         = true
  settings = {
    flatten_cname = false
    ipv4_only     = false
    ipv6_only     = false
  }
  tags    = []
  ttl     = 1
  type    = "CNAME"
  zone_id = var.zone_id
}

resource "cloudflare_dns_record" "pages_a_111" {
  comment         = null
  content         = "185.199.111.153"
  data            = null
  name            = "merecatholicity.com"
  priority        = null
  private_routing = null
  proxied         = true
  settings = {
  }
  tags    = []
  ttl     = 1
  type    = "A"
  zone_id = var.zone_id
}

resource "cloudflare_dns_record" "spf" {
  comment         = null
  content         = "\"v=spf1 include:_spf.mx.cloudflare.net ~all\""
  data            = null
  name            = "merecatholicity.com"
  priority        = null
  private_routing = null
  proxied         = false
  settings = {
  }
  tags    = []
  ttl     = 1
  type    = "TXT"
  zone_id = var.zone_id
}

resource "cloudflare_dns_record" "audio" {
  comment         = null
  content         = "public.r2.dev"
  data            = null
  name            = "audio.merecatholicity.com"
  priority        = null
  private_routing = null
  proxied         = true
  settings = {
    flatten_cname = false
    ipv4_only     = false
    ipv6_only     = false
  }
  tags    = []
  ttl     = 1
  type    = "CNAME"
  zone_id = var.zone_id
}

resource "cloudflare_dns_record" "pages_aaaa_8000" {
  comment         = null
  content         = "2606:50c0:8000::153"
  data            = null
  name            = "merecatholicity.com"
  priority        = null
  private_routing = null
  proxied         = true
  settings = {
  }
  tags    = []
  ttl     = 1
  type    = "AAAA"
  zone_id = var.zone_id
}

resource "cloudflare_dns_record" "mx_route1" {
  comment         = null
  content         = "route1.mx.cloudflare.net"
  data            = null
  name            = "merecatholicity.com"
  priority        = 21
  private_routing = null
  proxied         = false
  settings = {
  }
  tags    = []
  ttl     = 1
  type    = "MX"
  zone_id = var.zone_id
}

resource "cloudflare_dns_record" "pages_a_110" {
  comment         = null
  content         = "185.199.110.153"
  data            = null
  name            = "merecatholicity.com"
  priority        = null
  private_routing = null
  proxied         = true
  settings = {
  }
  tags    = []
  ttl     = 1
  type    = "A"
  zone_id = var.zone_id
}

resource "cloudflare_dns_record" "pages_aaaa_8003" {
  comment         = null
  content         = "2606:50c0:8003::153"
  data            = null
  name            = "merecatholicity.com"
  priority        = null
  private_routing = null
  proxied         = true
  settings = {
  }
  tags    = []
  ttl     = 1
  type    = "AAAA"
  zone_id = var.zone_id
}

resource "cloudflare_dns_record" "contact_api" {
  comment         = null
  content         = "100::"
  data            = null
  name            = "contact-api.merecatholicity.com"
  priority        = null
  private_routing = null
  proxied         = true
  settings = {
  }
  tags    = []
  ttl     = 1
  type    = "AAAA"
  zone_id = var.zone_id
}

# Lérins Press's address before lerinspress.com (lerins_press.tf, 2026-12-21),
# printed in the books: the worker redirects it for good, so this record stays.
# Since 2026-11-11 press.merecatholicity.com is served by the
# `lerins-press` worker (press/wrangler.jsonc), a static-assets Worker on a zone
# ROUTE, not a custom domain. A route needs a proxied record under it, and the
# record is declared here rather than made by wrangler. 100:: is the discard
# prefix Cloudflare's own docs give for a host that only a Worker answers.
resource "cloudflare_dns_record" "press" {
  comment         = "Lérins Press: the lerins-press worker's route (press/wrangler.jsonc)"
  content         = "100::"
  data            = null
  name            = "press.merecatholicity.com"
  priority        = null
  private_routing = null
  proxied         = true
  settings = {
  }
  tags    = []
  ttl     = 1
  type    = "AAAA"
  zone_id = var.zone_id
}

resource "cloudflare_dns_record" "mx_route2" {
  comment         = null
  content         = "route2.mx.cloudflare.net"
  data            = null
  name            = "merecatholicity.com"
  priority        = 17
  private_routing = null
  proxied         = false
  settings = {
  }
  tags    = []
  ttl     = 1
  type    = "MX"
  zone_id = var.zone_id
}

resource "cloudflare_dns_record" "pages_a_109" {
  comment         = null
  content         = "185.199.109.153"
  data            = null
  name            = "merecatholicity.com"
  priority        = null
  private_routing = null
  proxied         = true
  settings = {
  }
  tags    = []
  ttl     = 1
  type    = "A"
  zone_id = var.zone_id
}

resource "cloudflare_dns_record" "dmarc" {
  comment         = null
  content         = "\"v=DMARC1; p=none;\""
  data            = null
  name            = "_dmarc.merecatholicity.com"
  priority        = null
  private_routing = null
  proxied         = false
  settings = {
  }
  tags    = []
  ttl     = 1
  type    = "TXT"
  zone_id = var.zone_id
}

resource "cloudflare_dns_record" "dkim_cf2024" {
  comment         = null
  content         = "\"v=DKIM1; h=sha256; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAiweykoi+o48IOGuP7GR3X0MOExCUDY/BCRHoWBnh3rChl7WhdyCxW3jgq1daEjPPqoi7sJvdg5hEQVsgVRQP4DcnQDVjGMbASQtrY4WmB1VebF+RPJB2ECPsEDTpeiI5ZyUAwJaVX7r6bznU67g7LvFq35yIo4sdlmtZGV+i0H4cpYH9+3JJ78k\" \"m4KXwaf9xUJCWF6nxeD+qG6Fyruw1Qlbds2r85U9dkNDVAS3gioCvELryh1TxKGiVTkg4wqHTyHfWsp7KD3WQHYJn0RyfJJu6YEmL77zonn7p2SRMvTMP3ZEXibnC9gz3nnhR6wcYL8Q7zXypKTMD58bTixDSJwIDAQAB\""
  data            = null
  name            = "cf2024-1._domainkey.merecatholicity.com"
  priority        = null
  private_routing = null
  proxied         = false
  settings = {
  }
  tags    = []
  ttl     = 1
  type    = "TXT"
  zone_id = var.zone_id
}

resource "cloudflare_dns_record" "pages_a_108" {
  comment         = null
  content         = "185.199.108.153"
  data            = null
  name            = "merecatholicity.com"
  priority        = null
  private_routing = null
  proxied         = true
  settings = {
  }
  tags    = []
  ttl     = 1
  type    = "A"
  zone_id = var.zone_id
}

data "cloudflare_dns_record" "google_verification" {
  zone_id = var.zone_id
  filter = {
    type = "TXT"
    content = {
      contains = "google-site-verification="
    }
  }
}

import {
  to = cloudflare_dns_record.google_verification
  id = "${var.zone_id}/${data.cloudflare_dns_record.google_verification.id}"
}

resource "cloudflare_dns_record" "google_verification" {
  content = "\"google-site-verification=hXQnzwd7qhC9gbpqfELEyLtZytjQ08s1qsDAUG-eNQI\""
  name    = "merecatholicity.com"
  proxied = false
  ttl     = 3600
  type    = "TXT"
  zone_id = var.zone_id
}

resource "cloudflare_dns_record" "pages_aaaa_8002" {
  comment         = null
  content         = "2606:50c0:8002::153"
  data            = null
  name            = "merecatholicity.com"
  priority        = null
  private_routing = null
  proxied         = true
  settings = {
  }
  tags    = []
  ttl     = 1
  type    = "AAAA"
  zone_id = var.zone_id
}

# The R2 custom domain for the published PDFs (the sibling of audio above). The
# record is managed here; the bucket-to-domain binding behind it cannot be
# imported by the provider (README.md, "What Terraform cannot hold").
resource "cloudflare_dns_record" "files" {
  comment         = null
  content         = "public.r2.dev"
  data            = null
  name            = "files.merecatholicity.com"
  priority        = null
  private_routing = null
  proxied         = true
  settings = {
    flatten_cname = false
    ipv4_only     = false
    ipv6_only     = false
  }
  tags    = []
  ttl     = 1
  type    = "CNAME"
  zone_id = var.zone_id
}
