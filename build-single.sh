#!/bin/bash
# build ovn-network.html — single self-contained file that works on file://
set -e
OUT="ovn-network.html"
mkdir -p .build

# prepare js payloads: perl escape.pl escapes </script>, strips module syntax, fixes import.meta
perl escape.pl < assets/backgrounds/backgrounds.js > .build/bg.js
perl escape.pl < assets/system.js > .build/sys.js
perl escape.pl < assets/motion/motion.js > .build/mot.js
perl escape.pl < schematic.js > .build/sch.js
cat assets/system.css assets/ui/cards.css assets/motion/motion.css assets/backgrounds/backgrounds.css assets/layout/layout.css assets/icons/icon.css > .build/all.css

awk '
/<link rel="stylesheet" href="assets\/system.css">/ {
  print "<style>";
  while ((getline l < ".build/all.css") > 0) print l;
  close(".build/all.css");
  print "</style>";
  next;
}
/<link rel="stylesheet" href="assets\/ui\/cards.css">/ { next }
/<link rel="stylesheet" href="assets\/motion\/motion.css">/ { next }
/<link rel="stylesheet" href="assets\/backgrounds\/backgrounds.css">/ { next }
/<link rel="stylesheet" href="assets\/layout\/layout.css">/ { next }
/<link rel="stylesheet" href="assets\/icons\/icon.css">/ { next }
/<link rel="stylesheet" href="page.css">/ {
  print "<style>";
  while ((getline l < "page.css") > 0) print l;
  close("page.css");
  print "</style>";
  next;
}
/<script src="assets\/backgrounds\/backgrounds.js">/ {
  print "<script>(function(){";
  while ((getline l < ".build/bg.js") > 0) print l;
  close(".build/bg.js");
  print "})();</scr" "ipt>";
  next;
}
/<script type="module" src="assets\/system.js">/ {
  print "<script>(function(){";
  while ((getline l < ".build/sys.js") > 0) print l;
  close(".build/sys.js");
  print "})();</scr" "ipt>";
  next;
}
/<script type="module" src="assets\/motion\/motion.js">/ {
  print "<script>(function(){";
  while ((getline l < ".build/mot.js") > 0) print l;
  close(".build/mot.js");
  print "})();</scr" "ipt>";
  next;
}
/<script src="schematic.js" defer>/ {
  print "<script>(function(){";
  while ((getline l < ".build/sch.js") > 0) print l;
  close(".build/sch.js");
  print "})();</scr" "ipt>";
  next;
}
{ print }
' index.html > "$OUT"
rm -rf .build
echo "built: $(wc -c < $OUT) bytes"
echo "stray-close-tags-in-js: $(awk '/<script>$/,/<\/script>$/' "$OUT" | grep -c 'type=\"module\" src' || true)"
