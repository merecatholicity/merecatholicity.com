# Lérins Press: a static, single-page Lit site, apart from the main app.
# Its own npm project (package.json + package-lock.json here), its own dist/.
#
#   make run      build both storefronts, then serve the press at http://localhost:$(PORT)/ and the
#                 American Paperbacks (america/) at $(PORT) + 100, and rebuild on a save
#   make america  American Paperbacks alone, at http://localhost:8190/
#   make build    build dist/, what the worker serves: the press, and American Paperbacks in dist/_america/
#   make check    type-check src/ and scripts/
#   make cover SRC=<front image> NAME=<slug>
#                 a title's cover files from its front: WebP at 1000, 480 and 360 wide and a 48-wide wash (the
#                 page and the shelf) and an 800-wide .jpg (feeds, link previews)
#   make backcover SRC=<back image> NAME=<slug>-back
#                 a title's back cover files: WebP at 1000, 480 and 360 wide and an 800-wide .jpg
#   make placeholders  draw a "Cover coming soon" front for each collection whose books have no
#                 cover yet (scripts/placeholders.ts), in the same three files
#   make brand    cut the shield out of the logo and make the icons and the preview image
#   make deploy   build, then deploy dist/ to lerinspress.com, americanpaperbacks.com, and oldworldlibrary.com. CI's road
#                 (.github/workflows/press.yml): needs CLOUDFLARE_API_TOKEN.
#   make dry-run  build, then check the deploy without credentials (what a pull request runs)
#   make release ARGS="<slug> --hardcover <ASIN> [--date YYYY-MM-DD]"
#                 mark a book on sale in titles.json, press.json and schedule.json
#   make clean    remove dist/
PORT ?= 8090
export PORT

.PHONY: run america oldworld build check release cover backcover placeholders brand deploy dry-run clean

node_modules/.package-lock.json: package.json package-lock.json
	npm ci --no-audit --no-fund
	@touch $@

build: node_modules/.package-lock.json
	node scripts/build.ts
	node scripts/build.ts america
	node scripts/build.ts oldworld
	node scripts/mount.ts

run: build
	node scripts/serve.ts

america: node_modules/.package-lock.json
	node scripts/build.ts america
	node scripts/serve.ts america

oldworld: node_modules/.package-lock.json
	node scripts/build.ts oldworld
	node scripts/serve.ts oldworld

check: node_modules/.package-lock.json
	npx tsc -p tsconfig.json

deploy: build
	npx wrangler deploy

dry-run: build
	npx wrangler deploy --dry-run

release: node_modules/.package-lock.json
	@test -n "$(ARGS)" || { echo 'usage: make release ARGS="<slug> [--hardcover ASIN] [--paper ASIN] [--kindle ASIN] [--date YYYY-MM-DD]"'; exit 1; }
	node scripts/release.ts $(ARGS)

# The picture is never altered: only scaled and encoded. No crop, no retouch.
cover:
	@test -n "$(SRC)" -a -n "$(NAME)" || { echo "usage: make cover SRC=<front image> NAME=<slug>"; exit 1; }
	magick "$(SRC)" -strip -resize 1000x -quality 80 -define webp:method=6 content/covers/$(NAME).webp
	magick "$(SRC)" -strip -resize 480x -quality 78 -define webp:method=6 content/covers/$(NAME)-480.webp
	magick "$(SRC)" -strip -resize 360x -quality 76 -define webp:method=6 content/covers/$(NAME)-360.webp
	magick "$(SRC)" -strip -resize 48x -quality 60 -define webp:method=6 content/covers/$(NAME)-wash.webp
	magick "$(SRC)" -strip -resize 800x -quality 85 content/covers/$(NAME).jpg

backcover:
	@test -n "$(SRC)" -a -n "$(NAME)" || { echo "usage: make backcover SRC=<back image> NAME=<slug>-back"; exit 1; }
	magick "$(SRC)" -strip -resize 1000x -quality 80 -define webp:method=6 content/covers/$(NAME).webp
	magick "$(SRC)" -strip -resize 480x -quality 78 -define webp:method=6 content/covers/$(NAME)-480.webp
	magick "$(SRC)" -strip -resize 360x -quality 76 -define webp:method=6 content/covers/$(NAME)-360.webp
	magick "$(SRC)" -strip -resize 800x -quality 85 content/covers/$(NAME).jpg

placeholders: node_modules/.package-lock.json
	node scripts/placeholders.ts
	@for p in content/covers/*.png; do \
	  [ -e "$$p" ] || continue; n="$$(basename "$$p" .png)"; \
	  $(MAKE) -s cover SRC="$$p" NAME="$$n" && rm "$$p"; \
	  case "$$n" in soon-*) ;; *) rm -f "content/covers/$$n-wash.webp" ;; esac; \
	done

# The owner's logo (content/brand/lerins-press-logo.jpg) is the source of every brand image.
# The shield is cut from its textured ground by a flood fill from the corners, which the
# shield's unbroken gold border stops. The link-preview image (1200x630) feathers the whole
# lockup onto a blurred stretch of the logo's own ground. Rerun after a new logo, and look.
LOGO := content/brand/lerins-press-logo.jpg
SHIELD := content/brand/shield.png
brand:
	magick $(LOGO) -crop 340x520+222+175 +repage -alpha set -fuzz 14% -fill none \
	  -draw "color 0,0 floodfill" -draw "color 339,0 floodfill" -draw "color 0,519 floodfill" \
	  -draw "color 339,519 floodfill" -draw "color 170,8 floodfill" -trim +repage -strip $(SHIELD)
	magick $(SHIELD) -resize x144 -strip -quality 90 static/brand/shield-144.webp
	magick $(SHIELD) -resize x400 -strip -quality 90 static/brand/shield-400.webp
	magick $(SHIELD) -resize x280 -strip -quality 86 static/brand/shield-280.webp
	magick $(SHIELD) -resize 60x60 -gravity center -background none -extent 64x64 -strip static/favicon.png
	magick $(SHIELD) -resize 150x150 -gravity center -background '#0f1113' -extent 180x180 -strip static/apple-touch-icon.png
	magick $(LOGO) -crop 784x830+0+150 +repage -resize x610 \( +clone -fill black -colorize 100 \
	  -fill white -draw "rectangle 25,25 %[fx:w-25],%[fx:h-25]" -blur 0x18 \) -alpha off \
	  -compose CopyOpacity -composite png:- | magick $(LOGO) -crop 784x150+0+20 +repage \
	  -resize 1200x630\! -blur 0x30 png:- -gravity center -compose Over -composite -strip -quality 85 \
	  static/brand/og.jpg

clean:
	rm -rf dist dist-*
