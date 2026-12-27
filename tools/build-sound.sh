#!/bin/sh
# Cuts the game's sounds out of real recordings. Usage: build-sound.sh <folder with waves, stream, wind, boat and birds .ogg>
# They come from github.com/rafaelmardojai/blanket (data/resources/sounds); authors and licences are in the README.
set -e
in=$1 out=public
enc() { ffmpeg -v error -y "$@"; }
# Loops. The game joins their ends itself.
enc -ss 8 -t 46 -i "$in/waves.ogg" -af "highpass=f=45" -c:a aac -b:a 96k $out/surf.m4a
enc -ss 20 -t 14 -i "$in/stream.ogg" -ac 1 -af "highpass=f=250,volume=17dB,alimiter=limit=0.8" -c:a aac -b:a 72k $out/rush.m4a
enc -t 14.6 -i "$in/wind.ogg" -ac 1 -af "volume=5dB,alimiter=limit=0.8" -c:a aac -b:a 48k $out/wind.m4a
enc -ss 4 -t 42 -i "$in/birds.ogg" -ac 1 -af "highpass=f=900,volume=4dB" -c:a aac -b:a 56k $out/birds.m4a
# Single takes, laid end to end: five seconds each, and one second each.
takes() { # source, length of a take, filter, output, start times...
  src=$1 len=$2 fx=$3 to=$4 hold=$(awk "BEGIN { print $2 * 0.6 }"); shift 4
  args= chain= n=0
  for t in "$@"; do
    args="$args -ss $t -t $len -i $src"
    chain="$chain[$n:a]pan=mono|c0=0.5*c0+0.5*c1,$fx,afade=t=in:d=0.01,afade=t=out:st=$hold:d=$(awk "BEGIN { print $len - $hold }")[a$n];"
    n=$((n + 1))
  done
  i=0; while [ $i -lt $n ]; do chain="$chain[a$i]"; i=$((i + 1)); done
  enc $args -filter_complex "${chain}concat=n=$n:v=0:a=1" -c:a aac -b:a 80k "$to"
}
takes "$in/waves.ogg" 5 "volume=6dB,alimiter=limit=0.85" $out/crash.m4a 85.6 92.1 29.4 103.3
takes "$in/boat.ogg" 1 "highpass=f=90,volume=9dB,alimiter=limit=0.85" $out/slap.m4a 1.66 5.2 12.1 22.26 26.2
