#!/bin/sh
# LED-Dienst für die Anwender-LEDs U1..U6 des PFC300.
# Läuft im Container "pfc-led" (Image kbus-mosquitto:arm64, --privileged, Host-Netz), siehe install-led.sh.
#
# MQTT (ohne retain):  pfc/led/u<1..6>/set   Payload:
#     aus | gruen | rot | gelb                 Dauerlicht (gelb = rot + grün)
#     gruen:blink[:ms] | rot:blink[:ms] | gelb:blink[:ms]   Blinken, ms = Ein-/Auszeit (Standard 500)
#
# Sicherer Zustand: Kommt länger als TIMEOUT_S kein Lebenszeichen von Node-RED
# (Node-RED schreibt kbus/do/all/set mindestens jede Sekunde und LED-Befehle alle 5 s),
# werden alle Anwender-LEDs ausgeschaltet. Die System-LEDs (SYS, RUN, IO, MS, NS, TRM)
# werden nie angefasst.
LED_DIR=${LED_DIR:-/sys/class/leds}
PREFIX=${LED_PREFIX:-pca955x:}
BROKER=${BROKER:-127.0.0.1}
TIMEOUT_S=${TIMEOUT_S:-5}

wr() { [ -w "$1" ] && echo "$2" > "$1" 2>/dev/null; }

set_led() {            # $1 = u1..u6, $2 = Farbe, $3 = blink|"", $4 = ms
    for c in green red; do
        f="$LED_DIR/$PREFIX$1-$c"
        [ -d "$f" ] || continue
        on=0
        case "$2" in
            gruen|grün|green) [ "$c" = green ] && on=1 ;;
            rot|red)          [ "$c" = red ] && on=1 ;;
            gelb|orange|yellow) on=1 ;;
        esac
        if [ "$on" = 1 ] && [ "$3" = blink ]; then
            wr "$f/trigger" timer
            wr "$f/delay_on" "$4"
            wr "$f/delay_off" "$4"
        else
            wr "$f/trigger" none
            if [ "$on" = 1 ]; then wr "$f/brightness" 255; else wr "$f/brightness" 0; fi
        fi
    done
}

all_off() { for n in 1 2 3 4 5 6; do set_led "u$n" aus; done; }

trap 'all_off; exit 0' INT TERM
all_off
echo "pfc-led: bereit (Broker $BROKER, LEDs $LED_DIR/${PREFIX}u1..u6, Timeout ${TIMEOUT_S}s)"

state=off              # off = LEDs wegen fehlendem Lebenszeichen aus
while true; do
    mosquitto_sub -h "$BROKER" -v -t 'pfc/led/+/set' -t 'kbus/do/all/set' -t 'kbus/ao/all/set' | {
        while true; do
            t0=$(date +%s)
            if read -t "$TIMEOUT_S" topic payload; then
                case "$topic" in
                    pfc/led/u[1-6]/set)
                        u=${topic#pfc/led/}; u=${u%/set}
                        color=${payload%%:*}
                        mode=""; ms=500
                        case "$payload" in
                            *:blink:*) mode=blink; ms=${payload##*:} ;;
                            *:blink)   mode=blink ;;
                        esac
                        case "$ms" in ''|*[!0-9]*) ms=500 ;; esac
                        # nur bei Änderung schreiben (Node-RED wiederholt alle 5 s)
                        key="$color:$mode:$ms"
                        eval "old=\${last_$u:-}"
                        if [ "$old" != "$key" ] || [ "$state" = off ]; then
                            set_led "$u" "$color" "$mode" "$ms"
                            eval "last_$u=\$key"
                        fi
                        state=on ;;
                    *) : ;;                                  # Lebenszeichen von Node-RED
                esac
            else
                # BusyBox liefert bei Zeitablauf und Leitungsende denselben Code: über die Zeit unterscheiden
                [ $(( $(date +%s) - t0 )) -ge $((TIMEOUT_S - 1)) ] || break   # Broker weg -> neu verbinden
                if [ "$state" = on ]; then
                    echo "pfc-led: kein Lebenszeichen seit ${TIMEOUT_S}s -> LEDs aus"
                    all_off
                    for n in 1 2 3 4 5 6; do eval "last_u$n="; done
                    state=off
                fi
            fi
        done
    }
    all_off
    sleep 2
done
