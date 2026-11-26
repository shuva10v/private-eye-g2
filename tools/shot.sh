#!/bin/sh
# Save the glasses framebuffer after letting pending redraws land: tools/shot.sh <file.png>
python3 -c 'import time; time.sleep(0.6)'
curl -s "http://127.0.0.1:${SIM_PORT:-9899}/api/screenshot/glasses" -o "$1" && echo "$1"
