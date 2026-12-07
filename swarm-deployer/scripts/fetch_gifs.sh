#!/usr/bin/env bash
# Download the deploy/password GIFs (Tenor's top search hits, picked Dec 2026) into frontend/gifs/ and list them in
# gifs.json, which the UI picks from at random. Uses c.tenor.com (media.tenor.com is blocked on some networks). Run:  scripts/fetch_gifs.sh   (needs curl + python3; re-run safe)
set -euo pipefail
cd "$(dirname "$0")/../frontend/gifs"
while read -r kind url; do
  name="$kind-$(basename "$url")"
  [ -s "$name" ] && { echo "have $name"; continue; }
  curl -sSfL -m 60 --max-filesize 4000000 -A "Mozilla/5.0" -o "$name.part" "$url" || { echo "FAILED $url"; rm -f "$name.part"; continue; }
  if head -c 6 "$name.part" | grep -q '^GIF8[79]a'; then mv "$name.part" "$name"; echo "ok   $name"; else echo "not a gif: $url"; rm -f "$name.part"; fi
done <<'LIST'
success https://c.tenor.com/fFCZieAsZ0kAAAAM/spongebob-patrick.gif
success https://c.tenor.com/X4ovqUkrBD0AAAAM/cat-celebrate.gif
success https://c.tenor.com/qG7PGA4wC10AAAAM/shipit-squirrel.gif
success https://c.tenor.com/yMK9CxZ5LEkAAAAM/excited-fuego.gif
success https://c.tenor.com/wn4IlOZj4cIAAAAM/solar-highway-great-success.gif
failed https://c.tenor.com/sG1wya6cBGEAAAAM/task-failed-successfully.gif
failed https://c.tenor.com/scX-kVPwUn8AAAAM/this-is-fine.gif
failed https://c.tenor.com/Zz3rdWnvh2wAAAAM/fine-this-is-fine.gif
failed https://c.tenor.com/zWfAXsbVbGcAAAAM/failed-failure.gif
password_ok https://c.tenor.com/9oKxxP5rmTQAAAAM/happy-hacking-space-access-granted.gif
password_ok https://c.tenor.com/hX66uMWyld0AAAAM/cerebro-access-granted.gif
password_ok https://c.tenor.com/n3MH9VC34SoAAAAM/granted-jean-luc-picard.gif
password_ok https://c.tenor.com/-FyUi7pZ-aoAAAAM/unlocked-unlocking.gif
password_bad https://c.tenor.com/UTpI7WWMQQMAAAAM/denied-access-denied.gif
password_bad https://c.tenor.com/59D5FDlZ8QYAAAAM/nope-brennan-huff.gif
password_bad https://c.tenor.com/TZufO8ahgcYAAAAM/nope-just-nope.gif
password_bad https://c.tenor.com/JPGUSOJ3QxEAAAAM/monkey-frustrated.gif
password_bad https://c.tenor.com/T4JXoXFhdA8AAAAM/wrong-tomato.gif
LIST
python3 ../../scripts/index_gifs.py
