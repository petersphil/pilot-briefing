#!/bin/sh
# cron */5: keep the FAA NOTAM listener running.
D=/home/empress/faa-notam
NODE=/opt/alt/alt-nodejs12/root/usr/bin/node
cd "$D" || exit 1
PID=$(cat listener.pid 2>/dev/null)
# touch ~/faa-notam/restart.flag to force a restart (e.g. after changing .env)
if [ -f restart.flag ]; then rm -f restart.flag; [ -n "$PID" ] && grep -q listener.js /proc/$PID/cmdline 2>/dev/null && kill "$PID"; sleep 2; PID=; fi
if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null && grep -q listener.js /proc/$PID/cmdline 2>/dev/null; then exit 0; fi
# rotate log at ~5 MB
[ -f listener.log ] && [ "$(wc -c < listener.log)" -gt 5000000 ] && mv -f listener.log listener.log.1
nohup "$NODE" "$D/listener.js" >> listener.log 2>&1 &
echo "$(date -u +%FT%TZ) watchdog started $!" >> watchdog.log
