#!/usr/bin/python3
"""Counts one day of the record, apart from the app, to check the Day page.

count-day.py <record folder> <YYYY-MM-DD> <now in ms>

It walks the day second by second in its own way: for every terminal it keeps the
last thing that happened, and adds up time between one event and the next.
"""
import datetime as dt, glob, json, os, sys

folder, date, now = sys.argv[1], sys.argv[2], int(sys.argv[3])
start = dt.datetime.strptime(date, '%Y-%m-%d')
ms = lambda d: int(d.astimezone().timestamp() * 1000)
day_from, day_to = ms(start), min(ms(start + dt.timedelta(days=1)), now)

events = []
for path in sorted(glob.glob(os.path.join(folder, '*.jsonl'))):
    if os.path.basename(path)[:10] > date: continue
    for line in open(path, encoding='utf8', errors='replace'):
        try: e = json.loads(line)
        except ValueError: continue
        t = int(dt.datetime.fromisoformat(e['at']).timestamp() * 1000)
        if t < day_to: events.append((t, e['event'], e.get('terminal')))
events.sort(key=lambda e: e[0])

state, away, asleep, last = {}, False, False, day_from
waited = worked = 0
for t, event, who in events + [(day_to, 'end', None)]:
    span = t - last
    if span > 0:
        if not asleep: worked += span * sum(s == 'work' for s in state.values())
        if not away and not asleep: waited += span * sum(s == 'back' for s in state.values())
    last = max(last, t)
    if event == 'away': away = True
    elif event == 'here': away = False
    elif event == 'asleep': asleep = True
    elif event == 'awake': asleep = False
    elif event in ('asked', 'answered'): state[who] = 'work'
    elif event == 'finished': state[who] = 'back'
    elif event in ('read', 'needs_you'): state[who] = event
    elif event in ('started', 'done', 'closed'): state.pop(who, None)
print(json.dumps({'waited': waited, 'worked': worked}))
