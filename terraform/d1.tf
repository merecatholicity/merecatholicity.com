# EXISTENCE ONLY. Schema belongs to comments-worker/migrations/ via wrangler;
# the librarian's room is derived data rebuilt by ingest.py. A replace of any of
# these destroys the database.
#
# library_deep and library_deep2 have had no worker reading them since 2026-12-21
# (merecat keeps one room). They stay until the owner says to delete them.

resource "cloudflare_d1_database" "library_deep2" {
  account_id            = var.account_id
  jurisdiction          = null
  name                  = "merecat-library-deep2"
  primary_location_hint = null
  read_replication = {
    mode = "disabled"
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_d1_database" "library_deep" {
  account_id            = var.account_id
  jurisdiction          = null
  name                  = "merecat-library-deep"
  primary_location_hint = null
  read_replication = {
    mode = "disabled"
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_d1_database" "comments" {
  account_id            = var.account_id
  jurisdiction          = null
  name                  = "merecatholicity-comments"
  primary_location_hint = null
  # Read replicas (2026-09-17): the worker reads them through the Sessions API
  # for the read routes Domain.Consistency lists (comments-worker/src/dbsession.ts);
  # every other route, the crons and the Durable Objects use the primary.
  read_replication = {
    mode = "auto"
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_d1_database" "library" {
  account_id            = var.account_id
  jurisdiction          = null
  name                  = "merecat-library"
  primary_location_hint = null
  read_replication = {
    mode = "disabled"
  }

  lifecycle {
    prevent_destroy = true
  }
}

# Lérins Press's mailing list (2026-11-16): written by the contact worker's two list doors
# (contact-worker/src/list.ts, its schema in contact-worker/migrations/) and read by nothing on
# the web; the comments worker's daily backup dumps it beside the ledger. A replace would
# destroy every address on it.
resource "cloudflare_d1_database" "press_list" {
  account_id            = var.account_id
  jurisdiction          = null
  name                  = "lerins-press-list"
  primary_location_hint = null
  read_replication = {
    mode = "disabled"
  }

  lifecycle {
    prevent_destroy = true
  }
}
