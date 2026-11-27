#!/bin/bash
# usage: mkshot.sh <name> <hide-selector-or-none> <negmargin-or-0> [budget] [size]
# hides preceding sections with display:none and pulls target up by negative margin
NAME=$1; HIDE=$2; NEG=${3:-0}; BUDGET=${4:-5000}; SIZE=${5:-1440,900}
STYLE=""
if [ "$HIDE" != "none" ]; then STYLE="$STYLE $HIDE{display:none!important}"; fi
if [ "$NEG" != "0" ]; then STYLE="$STYLE main>section,footer.closing{margin-top:0} #NT{position:relative}"; fi
INJECT="<style>$STYLE</style><script>addEventListener('load',function(){setTimeout(function(){window.scrollTo(0,$NEG)},50)})</script>"
sed "s|</body>|$INJECT</body>|" index.html > "__shot_$NAME.html"
"C:/Program Files/Google/Chrome/Application/chrome.exe" --headless --disable-gpu --screenshot="C:\Users\LENOVO\Desktop\work\openstack\shots\$NAME.png" --window-size=$SIZE --virtual-time-budget=$BUDGET --hide-scrollbars "file:///C:/Users/LENOVO/Desktop/work/openstack/__shot_$NAME.html" 2>/dev/null | tail -1
rm -f "__shot_$NAME.html"
ls -la "shots/$NAME.png" 2>/dev/null | awk '{print $5, $9}'
