const React = Spicetify.React;

function WaveVisualizerPlus() {
    const canvasRef = React.useRef(null);
    const audioDataRef = React.useRef({ segments: [], beats: [], loudnessHistory: [] });

    // Dynamic colors
    const colorBotRef = React.useRef({ r: 30, g: 215, b: 96 });
    const colorTopRef = React.useRef({ r: 255, g: 255, b: 255 });

    const [config, setConfig] = React.useState(() => {
        const storageKey = "WaveVisualizerPlus_config";
        const saved = localStorage.getItem(storageKey) || localStorage.getItem("viz_config");
        const defaultCfg = {
            sensitivity: 1.0,
            friction: 0.85,
            tension: 0.08,
            bars: 84,
            brightness: 150,
            delay: 0,
            backBars: false,
            backBarsDelay: 0,
            backBarsOpacity: 50,
            bgVisible: false,
            hexBg: "#000000",
            colorAvgSens: 75,
            whiteDistSens: 100,       // 0..200: how strongly colors closer to white are penalized
            whiteCoverThreshold: 35,  // 0..100 (%): if near-white covers >= this % of cover, allow white
                                               neon: 100,
                                               scanlines: true,
                                               scanlineScale: 4,
                                               cornerRadius: 4,
                                               direction: "bottom-top", // "bottom-top" | "top-bottom" | "left-right" | "right-left"
                                               outline: false,
                                               outlineWidth: 1.5,
                                               outlineAuto: true,
                                               manual: false,
                                               hexBot: "#1db954",
                                               hexTop: "#ffffff",
                                               hexOutline: "#8ee0ab"
        };
        try {
            const parsed = saved ? { ...defaultCfg, ...JSON.parse(saved) } : defaultCfg;
            if (typeof parsed.neon !== "number") {
                parsed.neon = typeof parsed.crtBloom === "number" ? parsed.crtBloom : 100;
            }
            parsed.neon = Math.max(1, Math.min(300, parsed.neon));
            parsed.backBars = Boolean(parsed.backBars ?? false);
            parsed.backBarsDelay = Math.max(-300, Math.min(300, parsed.backBarsDelay ?? 0));
            parsed.backBarsOpacity = Math.max(0, Math.min(100, parsed.backBarsOpacity ?? 50));
            parsed.bgVisible = Boolean(parsed.bgVisible ?? false);
            parsed.hexBg = /^#?[0-9a-f]{3}([0-9a-f]{3})?$/i.test((parsed.hexBg || "").trim())
            ? (parsed.hexBg.trim().startsWith("#") ? parsed.hexBg.trim() : `#${parsed.hexBg.trim()}`)
            : "#000000";
            parsed.whiteDistSens = Math.max(0, Math.min(200, parsed.whiteDistSens ?? 100));
            parsed.whiteCoverThreshold = Math.max(0, Math.min(100, parsed.whiteCoverThreshold ?? 35));
            return parsed;
        } catch (e) { return defaultCfg; }
    });

    const [topColorHex, setTopColorHex] = React.useState("#ffffff");

    // --- HELPER: HEX TO RGB ---
    const hexToRgb = (hex) => {
        if (!hex) return null;
        hex = hex.replace('#', '');
        if (hex.length === 3) {
            hex = hex.split('').map(c => c + c).join('');
        }
        return {
            r: parseInt(hex.substring(0, 2), 16) || 0,
            g: parseInt(hex.substring(2, 4), 16) || 0,
            b: parseInt(hex.substring(4, 6), 16) || 0
        };
    };

    const rgbToHex = ({ r, g, b }) => {
        const toHex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
        return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
    };

    const averageRgb = (a, b) => ({
        r: Math.round((a.r + b.r) / 2),
                                  g: Math.round((a.g + b.g) / 2),
                                  b: Math.round((a.b + b.b) / 2)
    });

    // Perceived luminance (0..1) for comparing brightness
    const getLuminance = ({ r, g, b }) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

    // Color distance (0..~441.67)
    const colorDistance = (a, b) => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);

    // Distance from pure white (0 = white, ~441.67 = black)
    const distanceFromWhite = (rgb) => colorDistance(rgb, { r: 255, g: 255, b: 255 });

    // Whether a pixel/color counts as "near white"
    const isNearWhite = (rgb) => distanceFromWhite(rgb) < 65 || (rgb.r > 235 && rgb.g > 235 && rgb.b > 235);

    // Adjust brightness without washing out to white
    const scaleRgb = ({ r, g, b }, factor) => ({
        r: Math.max(0, Math.min(255, Math.round(r * factor))),
                                               g: Math.max(0, Math.min(255, Math.round(g * factor))),
                                               b: Math.max(0, Math.min(255, Math.round(b * factor)))
    });

    // Boost saturation slightly for neon tube glow without turning white
    const toNeonRgb = ({ r, g, b }, boost = 1.2) => {
        const avg = (r + g + b) / 3;
        return {
            r: Math.max(0, Math.min(255, Math.round(avg + (r - avg) * boost))),
            g: Math.max(0, Math.min(255, Math.round(avg + (g - avg) * boost))),
            b: Math.max(0, Math.min(255, Math.round(avg + (b - avg) * boost)))
        };
    };

    // Order any two RGB colors so `bot` is darker and `top` is brighter
    const orderDarkToBright = (c1, c2) => {
        if (getLuminance(c1) <= getLuminance(c2)) {
            return { bot: c1, top: c2 };
        }
        return { bot: c2, top: c1 };
    };

    const syncTopColorState = () => {
        const nextHex = rgbToHex(colorTopRef.current);
        setTopColorHex((prev) => (prev === nextHex ? prev : nextHex));
    };

    // Average all pixels within `maxDist` of `seedColor`
    const averageNearbyColors = (pixels, seedColor, maxDist) => {
        if (!pixels || pixels.length === 0 || !seedColor) return seedColor;
        let rSum = 0, gSum = 0, bSum = 0, count = 0;

        for (let i = 0; i < pixels.length; i++) {
            const p = pixels[i];
            if (colorDistance(p, seedColor) <= maxDist) {
                rSum += p.r;
                gSum += p.g;
                bSum += p.b;
                count++;
            }
        }

        if (count === 0) return seedColor;
        return {
            r: Math.round(rSum / count),
            g: Math.round(gSum / count),
            b: Math.round(bSum / count)
        };
    };

    // --- GET DYNAMIC ALBUM COLOR (CONTRASTING DARK BOTTOM / BRIGHT TOP + AVERAGING + WHITE PREFERENCE) ---
    const colorApiFailedRef = React.useRef(false);
    const coverPixelsRef = React.useRef([]);
    const rawSeedsRef = React.useRef(null);
    const whiteRatioRef = React.useRef(0);

    const toImageUrl = (u) => {
        if (!u) return null;
        return u.startsWith("spotify:image:") ? "https://i.scdn.co/image/" + u.slice(14) : u;
    };

    const getCoverUrl = () => {
        const meta = Spicetify.Player.data?.item?.metadata || {};
        return toImageUrl(meta.image_xlarge_url || meta.image_large_url || meta.image_url);
    };

    const scoreCandidateWithWhitePreference = (baseScore, rgb, whiteRatio, whiteDistSens, whiteCoverThreshold) => {
        const whitePct = whiteRatio * 100;
        const allowWhite = whitePct >= (whiteCoverThreshold ?? 35);
        const distWhite = distanceFromWhite(rgb);
        const farFromWhiteNorm = Math.min(1, distWhite / 260);
        const sensFactor = (whiteDistSens ?? 100) / 100;

        if (allowWhite) {
            return baseScore * (0.85 + farFromWhiteNorm * 0.15 * Math.min(1, sensFactor));
        }

        const closenessToWhite = Math.max(0, 1 - distWhite / 160);
        const preferenceBoost = 0.65 + farFromWhiteNorm * 0.7 * sensFactor;
        const whitePenalty = 1 - closenessToWhite * Math.min(0.85, 0.65 * sensFactor);
        return Math.max(0.0001, baseScore * preferenceBoost * whitePenalty);
    };

    const computeSeedsFromBuckets = (buckets, whiteRatio, avgSens, whiteDistSens, whiteCoverThreshold) => {
        const thresholdPct = whiteCoverThreshold ?? 35;
        const allowWhite = (whiteRatio * 100) >= thresholdPct;

        if (!buckets || buckets.length === 0) {
            return orderDarkToBright(
                { r: 28, g: 32, b: 38 },
                allowWhite ? { r: 245, g: 247, b: 250 } : { r: 205, g: 214, b: 226 }
            );
        }

        const ranked = buckets
        .map((b) => ({
            ...b,
            adjScore: scoreCandidateWithWhitePreference(b.baseScore, b.rgb, whiteRatio, whiteDistSens, thresholdPct)
        }))
        .sort((a, b) => b.adjScore - a.adjScore);

        const seedA = ranked[0].rgb;
        let seedB = null;
        let bestContrastScore = -1;

        for (let i = 1; i < ranked.length; i++) {
            const cand = ranked[i];
            if (!allowWhite && isNearWhite(cand.rgb) && (whiteDistSens ?? 100) > 25) continue;

            const dist = colorDistance(seedA, cand.rgb);
            const lumDiff = Math.abs(getLuminance(seedA) - cand.lum);
            if (dist < 70) continue;

            const contrastScore = dist * 0.6 + lumDiff * 240 + cand.adjScore * 140;
            if (contrastScore > bestContrastScore) {
                bestContrastScore = contrastScore;
                seedB = cand.rgb;
            }
        }

        if (!seedB) {
            const pLum = getLuminance(seedA);
            seedB = pLum < 0.45
            ? scaleRgb(seedA, 1.85)
            : scaleRgb(seedA, 0.35);
            if (colorDistance(seedA, seedB) < 60) {
                seedB = pLum < 0.45
                ? (allowWhite ? { r: 240, g: 244, b: 248 } : { r: 185, g: 210, b: 225 })
                : { r: 24, g: 28, b: 36 };
            }
        }

        return orderDarkToBright(seedA, seedB);
    };

    const coverBucketsRef = React.useRef([]);

    const applyAveragedSeeds = (seeds, pixels, avgSens) => {
        if (!seeds) return false;
        const maxDist = Math.max(5, avgSens ?? 75);
        const avgBot = averageNearbyColors(pixels, seeds.bot, maxDist);
        const avgTop = averageNearbyColors(pixels, seeds.top, maxDist);
        const ordered = orderDarkToBright(avgBot, avgTop);
        colorBotRef.current = ordered.bot;
        colorTopRef.current = ordered.top;
        syncTopColorState();
        return true;
    };

    const extractFromCover = (url) => new Promise((resolve) => {
        if (!url) return resolve(null);
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
            try {
                const S = 32;
                const c = document.createElement("canvas");
                c.width = c.height = S;
                const cx = c.getContext("2d", { willReadFrequently: true });
                cx.drawImage(img, 0, 0, S, S);
                const d = cx.getImageData(0, 0, S, S).data;

                const colorMap = {};
                const validPixels = [];
                let totalPixels = 0;
                let chromaticPixels = 0;
                let nearWhitePixels = 0;

                for (let i = 0; i < d.length; i += 4) {
                    const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
                    if (a < 128) continue;
                    totalPixels++;

                    const rgb = { r, g, b };
                    validPixels.push(rgb);

                    if (isNearWhite(rgb)) {
                        nearWhitePixels++;
                    }

                    const max = Math.max(r, g, b), min = Math.min(r, g, b);
                    const sat = max === 0 ? 0 : (max - min) / max;
                    const lum = getLuminance(rgb);

                    if (sat > 0.15 && lum > 0.08 && lum < 0.92) {
                        chromaticPixels++;
                    }

                    const step = 32;
                    const qr = Math.min(255, Math.round(r / step) * step);
                    const qg = Math.min(255, Math.round(g / step) * step);
                    const qb = Math.min(255, Math.round(b / step) * step);
                    const key = `${qr},${qg},${qb}`;

                    if (!colorMap[key]) {
                        colorMap[key] = { count: 0, rSum: 0, gSum: 0, bSum: 0, satSum: 0 };
                    }
                    colorMap[key].count++;
                    colorMap[key].rSum += r;
                    colorMap[key].gSum += g;
                    colorMap[key].bSum += b;
                    colorMap[key].satSum += sat;
                }

                if (totalPixels === 0) return resolve(null);
                coverPixelsRef.current = validPixels;

                const whiteRatio = nearWhitePixels / totalPixels;
                whiteRatioRef.current = whiteRatio;

                const buckets = Object.values(colorMap).map((b) => {
                    const rgb = {
                        r: Math.round(b.rSum / b.count),
                                                            g: Math.round(b.gSum / b.count),
                                                            b: Math.round(b.bSum / b.count)
                    };
                    const avgSat = b.satSum / b.count;
                    const freq = b.count / totalPixels;
                    return {
                        rgb,
                        lum: getLuminance(rgb),
                                                            baseScore: freq * (0.6 + avgSat * 1.4)
                    };
                });

                if (chromaticPixels / totalPixels < 0.03 || buckets.length === 0) {
                    coverBucketsRef.current = [];
                    const orderedSeeds = computeSeedsFromBuckets(
                        [],
                        whiteRatio,
                        config.colorAvgSens,
                        config.whiteDistSens,
                        config.whiteCoverThreshold
                    );
                    rawSeedsRef.current = orderedSeeds;
                    return resolve(orderedSeeds);
                }

                coverBucketsRef.current = buckets;
                const orderedSeeds = computeSeedsFromBuckets(
                    buckets,
                    whiteRatio,
                    config.colorAvgSens,
                    config.whiteDistSens,
                    config.whiteCoverThreshold
                );
                rawSeedsRef.current = orderedSeeds;
                resolve(orderedSeeds);
            } catch (e) { resolve(null); }
        };
        img.onerror = () => resolve(null);
        img.src = url;
    });

    const updateDynamicColor = async (forceCoverReload = true) => {
        if (config.manual) return;

        if (!forceCoverReload && coverPixelsRef.current.length > 0) {
            const recomputedSeeds = computeSeedsFromBuckets(
                coverBucketsRef.current,
                whiteRatioRef.current,
                config.colorAvgSens,
                config.whiteDistSens,
                config.whiteCoverThreshold
            );
            rawSeedsRef.current = recomputedSeeds;
            applyAveragedSeeds(recomputedSeeds, coverPixelsRef.current, config.colorAvgSens);
            return;
        }

        const seeds = await extractFromCover(getCoverUrl());
        if (seeds) {
            applyAveragedSeeds(seeds, coverPixelsRef.current, config.colorAvgSens);
            return;
        }

        const uri = Spicetify.Player.data?.item?.uri;
        if (uri && !colorApiFailedRef.current) {
            try {
                const colors = await Spicetify.colorExtractor(uri);
                const c1Hex = colors?.DARK_VIBRANT || colors?.PROMINENT || colors?.VIBRANT;
                const c2Hex = colors?.LIGHT_VIBRANT || colors?.VIBRANT || colors?.PROMINENT;
                const c1 = /^#?[0-9a-f]{6}$/i.test(c1Hex?.trim() || "") ? hexToRgb(c1Hex.trim()) : null;
                const c2 = /^#?[0-9a-f]{6}$/i.test(c2Hex?.trim() || "") ? hexToRgb(c2Hex.trim()) : null;

                if (c1 && c2 && colorDistance(c1, c2) > 40) {
                    const ordered = orderDarkToBright(c1, c2);
                    colorBotRef.current = ordered.bot;
                    colorTopRef.current = ordered.top;
                    syncTopColorState();
                    return;
                }
                if (c1) {
                    const ordered = orderDarkToBright(c1, scaleRgb(c1, 1.75));
                    colorBotRef.current = ordered.bot;
                    colorTopRef.current = ordered.top;
                    syncTopColorState();
                    return;
                }
            } catch (e) {
                colorApiFailedRef.current = true;
            }
        }

        const fallback = orderDarkToBright({ r: 20, g: 110, b: 58 }, { r: 120, g: 245, b: 165 });
        colorBotRef.current = fallback.bot;
        colorTopRef.current = fallback.top;
        syncTopColorState();
    };

    // --- EFFECT: WATCH CONFIG CHANGES ---
    const prevColorAvgSensRef = React.useRef(config.colorAvgSens);
    const prevWhiteDistSensRef = React.useRef(config.whiteDistSens);
    const prevWhiteCoverThresholdRef = React.useRef(config.whiteCoverThreshold);
    const prevManualRef = React.useRef(config.manual);
    const prevHexBotRef = React.useRef(config.hexBot);
    const prevHexTopRef = React.useRef(config.hexTop);

    React.useEffect(() => {
        localStorage.setItem("WaveVisualizerPlus_config", JSON.stringify(config));
        if (config.manual) {
            const bot = hexToRgb(config.hexBot) || { r: 30, g: 215, b: 96 };
            const top = hexToRgb(config.hexTop) || { r: 255, g: 255, b: 255 };
            const ordered = orderDarkToBright(bot, top);
            colorBotRef.current = ordered.bot;
            colorTopRef.current = ordered.top;
            syncTopColorState();
        } else if (
            prevManualRef.current !== config.manual ||
            prevColorAvgSensRef.current !== config.colorAvgSens ||
            prevWhiteDistSensRef.current !== config.whiteDistSens ||
            prevWhiteCoverThresholdRef.current !== config.whiteCoverThreshold ||
            prevHexBotRef.current !== config.hexBot ||
            prevHexTopRef.current !== config.hexTop
        ) {
            updateDynamicColor(false);
        }

        prevColorAvgSensRef.current = config.colorAvgSens;
        prevWhiteDistSensRef.current = config.whiteDistSens;
        prevWhiteCoverThresholdRef.current = config.whiteCoverThreshold;
        prevManualRef.current = config.manual;
        prevHexBotRef.current = config.hexBot;
        prevHexTopRef.current = config.hexTop;
    }, [config]);

    const fetchAudioData = async () => {
        const item = Spicetify.Player.data?.item;
        if (!item) return;
        await updateDynamicColor(true);
        try {
            const data = await Spicetify.getAudioData(item.uri);
            audioDataRef.current = data ? { segments: data.segments || [], beats: data.beats || [], loudnessHistory: [] } : { segments: [], beats: [], loudnessHistory: [] };
        } catch (e) {
            audioDataRef.current = { segments: [], beats: [], loudnessHistory: [] };
        }
    };

    // Append a tip-rounded rectangle onto `target` (CanvasRenderingContext2D or Path2D)
    const appendTipRoundedRect = (target, x, y, w, h, radius, direction) => {
        if (w <= 0 || h <= 0) return;
        const maxR = Math.min(w / 2, h / 2, Math.max(0, radius || 0));

        let radii = [0, 0, 0, 0];
        if (direction === "bottom-top") radii = [maxR, maxR, 0, 0];
        else if (direction === "top-bottom") radii = [0, 0, maxR, maxR];
        else if (direction === "left-right") radii = [0, maxR, maxR, 0];
        else radii = [maxR, 0, 0, maxR];

        if (typeof target.roundRect === "function") {
            target.roundRect(x, y, w, h, radii);
        } else {
            const [tl, tr, br, bl] = radii;
            target.moveTo(x + tl, y);
            target.lineTo(x + w - tr, y);
            if (tr > 0) target.quadraticCurveTo(x + w, y, x + w, y + tr);
            target.lineTo(x + w, y + h - br);
            if (br > 0) target.quadraticCurveTo(x + w, y + h, x + w - br, y + h);
            target.lineTo(x + bl, y + h);
            if (bl > 0) target.quadraticCurveTo(x, y + h, x, y + h - bl);
            target.lineTo(x, y + tl);
            if (tl > 0) target.quadraticCurveTo(x, y, x + tl, y);
            target.closePath();
        }
    };

    const traceTipRoundedRect = (ctx, x, y, w, h, radius, direction) => {
        if (w <= 0 || h <= 0) return;
        ctx.beginPath();
        appendTipRoundedRect(ctx, x, y, w, h, radius, direction);
    };

    React.useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const ctx = canvas.getContext('2d', { alpha: true });
        canvas.style.backgroundColor = 'transparent';
        let animationId;
        let heights = new Array(200).fill(5), vels = new Array(200).fill(0);
        let backHeights = new Array(200).fill(5), backVels = new Array(200).fill(0);
        let lastT = performance.now(), internalClock = 0, lastP = 0;

        fetchAudioData();
        const onSongChange = () => fetchAudioData();
        Spicetify.Player.addEventListener("songchange", onSongChange);

        const computeBandsAtTime = (targetTime, segments, beats, loudnessHistory, isPlaying) => {
            const bands = new Array(16).fill(0);
            let volume = 0;

            if (isPlaying && segments && segments.length > 0) {
                const sIdx = segments.findIndex(s => targetTime >= s.start && targetTime < (s.start + s.duration));
                if (sIdx !== -1) {
                    const s1 = segments[sIdx], s2 = segments[sIdx + 1] || s1;
                    const ease = (1 - Math.cos(Math.max(0, Math.min(1, (targetTime - s1.start) / s1.duration)) * Math.PI)) / 2;

                    loudnessHistory.push(s1.loudness_max);
                    if (loudnessHistory.length > 100) loudnessHistory.shift();
                    const avgLoudness = Math.max(...loudnessHistory, -20);

                    volume = Math.pow(Math.max(0, (s1.loudness_max + 60) / (avgLoudness + 60)), 2.2);

                    const beat = beats.find(b => targetTime >= b.start && targetTime < (b.start + b.duration));
                    const beatImpact = (beat ? Math.max(0, 1 - (targetTime - beat.start) / (beat.duration * 0.7)) : 0) * 1.2;

                    const interpPitches = s1.pitches.map((p, i) => (p * (1 - ease)) + ((s2.pitches?.[i] ?? p) * ease));
                    const interpTimbre = (s1.timbre || []).map((t, i) => (t * (1 - ease)) + ((s2.timbre?.[i] ?? t) * ease));

                    const bassEnergy = ((interpTimbre[0] || 0) + 100) / 200 + (interpTimbre[1] || 0) * 0.005 + beatImpact;
                    const trebleEnergy = ((interpTimbre[2] || 0) + (interpTimbre[3] || 0)) * 0.008;

                    for (let b = 0; b < 16; b++) {
                        let val = 0;
                        if (b < 4) {
                            const pSum = (interpPitches[0] + interpPitches[1] + interpPitches[7]) / 3;
                            val = (bassEnergy * 0.75 + pSum * 0.25) * (1.2 - (b * 0.08));
                        } else if (b < 11) {
                            const pIdx = (b - 4) * 2;
                            const pVal = (interpPitches[pIdx % 12] + interpPitches[(pIdx + 4) % 12]) / 2;
                            val = pVal * 0.85 + (volume * 0.3);
                        } else {
                            const pIdx = (b - 11) * 3;
                            val = (interpPitches[pIdx % 12] * 0.35) + Math.max(0, trebleEnergy) * 0.65 + (volume * 0.2);
                        }
                        bands[b] = Math.max(0, val * volume);
                    }
                }
            }

            return { bands, volume };
        };

        const stepBarPhysics = (n, bands, heightsArr, velsArr, slotSize, barThickness, direction, maxSpan, isPlaying) => {
            const rects = new Array(n);
            for (let i = 0; i < n; i++) {
                const pos = (i / (n - 1)) * 15;
                const iL = Math.floor(pos);
                const iR = Math.min(15, iL + 1);
                const p = pos - iL;
                const curve = (1 - Math.cos(p * Math.PI)) / 2;

                let tH = isPlaying ? ((bands[iL] * (1 - curve)) + (bands[iR] * curve)) * maxSpan + 5 : 5;
                velsArr[i] = (velsArr[i] + (tH - heightsArr[i]) * config.tension) * config.friction;
                heightsArr[i] += velsArr[i];

                const len = Math.max(5, heightsArr[i]);
                const slotPos = i * slotSize;

                if (direction === "bottom-top") {
                    rects[i] = { x: slotPos, y: canvas.height - len, w: barThickness, h: len };
                } else if (direction === "top-bottom") {
                    rects[i] = { x: slotPos, y: 0, w: barThickness, h: len };
                } else if (direction === "left-right") {
                    rects[i] = { x: 0, y: slotPos, w: len, h: barThickness };
                } else {
                    rects[i] = { x: canvas.width - len, y: slotPos, w: len, h: barThickness };
                }
            }
            return rects;
        };

        const renderLoop = (now) => {
            if (!canvas?.parentElement) { animationId = requestAnimationFrame(renderLoop); return; }

            if (canvas.width !== canvas.parentElement.clientWidth || canvas.height !== canvas.parentElement.clientHeight) {
                canvas.width = canvas.parentElement.clientWidth;
                canvas.height = canvas.parentElement.clientHeight;
            }

            ctx.clearRect(0, 0, canvas.width, canvas.height);

            const isPlaying = Spicetify.Player.isPlaying();
            const { segments, beats, loudnessHistory } = audioDataRef.current;
            const pProg = (Spicetify.Player.getProgress() || 0) / 1000;
            const dt = (now - lastT) / 1000;
            lastT = now;

            if (pProg !== lastP) {
                internalClock += (pProg - internalClock) * 0.8;
                lastP = pProg;
            } else if (isPlaying) {
                internalClock += dt;
            }

            const exactTime = internalClock + (config.delay / 1000);
            const n = config.bars || 84;
            const direction = config.direction || "bottom-top";
            const isHorizontal = direction === "left-right" || direction === "right-left";
            const maxSpan = isHorizontal
            ? canvas.width * 0.75 * (config.sensitivity || 1.0)
            : canvas.height * 0.75 * (config.sensitivity || 1.0);

            const { bands: pseudoFreqBands, volume: avgNormalizedVolume } = computeBandsAtTime(
                exactTime,
                segments,
                beats,
                loudnessHistory,
                isPlaying
            );

            const backExactTime = internalClock + ((config.backBarsDelay ?? 0) / 1000);
            const { bands: backFreqBands, volume: backVolume } = config.backBars
            ? computeBandsAtTime(backExactTime, segments, beats, [], isPlaying)
            : { bands: null, volume: 0 };

            const brightnessFactor = 0.5 + ((config.brightness ?? 150) / 255) * 0.85;
            const cBot = scaleRgb(colorBotRef.current, brightnessFactor);
            const cTop = scaleRgb(colorTopRef.current, brightnessFactor);

            // Derive a dedicated, color-accurate neon glow color from the active top/bottom palette
            const neonBase = toNeonRgb(averageRgb(cBot, cTop), 1.25);

            // Outline color: default is average of top and bottom colors, unless custom outline is active
            const customOutlineRgb = hexToRgb(config.hexOutline);
            const outlineRgb = (!config.outlineAuto && customOutlineRgb)
            ? scaleRgb(customOutlineRgb, brightnessFactor)
            : averageRgb(cBot, cTop);

            const trackLength = isHorizontal ? canvas.height : canvas.width;
            const slotSize = trackLength / n;
            const barThickness = Math.max(1, slotSize - 2);
            const barRects = stepBarPhysics(n, pseudoFreqBands, heights, vels, slotSize, barThickness, direction, maxSpan, isPlaying);
            const backBarRects = config.backBars
            ? stepBarPhysics(n, backFreqBands, backHeights, backVels, slotSize, barThickness, direction, maxSpan, isPlaying)
            : null;

            const makeBarGradient = (alphaScale = 1) => {
                let grad;
                if (direction === "bottom-top") {
                    grad = ctx.createLinearGradient(0, canvas.height, 0, canvas.height - maxSpan);
                } else if (direction === "top-bottom") {
                    grad = ctx.createLinearGradient(0, 0, 0, maxSpan);
                } else if (direction === "left-right") {
                    grad = ctx.createLinearGradient(0, 0, maxSpan, 0);
                } else {
                    grad = ctx.createLinearGradient(canvas.width, 0, canvas.width - maxSpan, 0);
                }
                grad.addColorStop(0, `rgba(${cBot.r}, ${cBot.g}, ${cBot.b}, ${alphaScale})`);
                grad.addColorStop(1, `rgba(${cTop.r}, ${cTop.g}, ${cTop.b}, ${alphaScale})`);
                return grad;
            };

            // 100 = 1.0x old 100 max; 300 = 3.0x old 100 max
            const neonVal = Math.max(1, Math.min(300, config.neon ?? 100));
            const glowMultiplier = neonVal <= 100
            ? neonVal / 100
            : 1 + ((neonVal - 100) / 200) * 2;

            const renderBarSet = (rects, volumeForGlow, opacityMultiplier = 1) => {
                if (opacityMultiplier <= 0) return;

                const baseBlurAt100 = 18 + volumeForGlow * 22;
                const baseAlphaAt100 = 0.45 + volumeForGlow * 0.35;

                const blurPx = baseBlurAt100 * glowMultiplier;
                const glowAlpha = Math.min(1, baseAlphaAt100 * glowMultiplier);
                const fillAlpha = Math.min(0.85, 0.18 * glowMultiplier);

                const glowPath = new Path2D();
                for (let i = 0; i < n; i++) {
                    const r = rects[i];
                    appendTipRoundedRect(glowPath, r.x, r.y, r.w, r.h, config.cornerRadius, direction);
                }

                ctx.save();
                ctx.globalAlpha = opacityMultiplier;
                ctx.shadowBlur = blurPx;
                ctx.shadowColor = `rgba(${neonBase.r}, ${neonBase.g}, ${neonBase.b}, ${glowAlpha})`;
                ctx.fillStyle = `rgba(${neonBase.r}, ${neonBase.g}, ${neonBase.b}, ${fillAlpha})`;
                ctx.fill(glowPath);
                ctx.restore();

                // Core Bar Pass
                ctx.save();
                ctx.globalAlpha = opacityMultiplier;
                ctx.shadowBlur = 0;
                ctx.shadowColor = 'transparent';
                ctx.fillStyle = makeBarGradient(1);

                for (let i = 0; i < n; i++) {
                    const r = rects[i];
                    traceTipRoundedRect(ctx, r.x, r.y, r.w, r.h, config.cornerRadius, direction);
                    ctx.fill();
                }
                ctx.restore();

                // Optional Outline Pass
                if (config.outline && (config.outlineWidth || 0) > 0) {
                    ctx.save();
                    ctx.globalAlpha = opacityMultiplier;
                    ctx.shadowBlur = 0;
                    ctx.shadowColor = 'transparent';
                    ctx.lineWidth = config.outlineWidth;
                    ctx.strokeStyle = `rgb(${outlineRgb.r}, ${outlineRgb.g}, ${outlineRgb.b})`;
                    for (let i = 0; i < n; i++) {
                        const r = rects[i];
                        traceTipRoundedRect(ctx, r.x, r.y, r.w, r.h, config.cornerRadius, direction);
                        ctx.stroke();
                    }
                    ctx.restore();
                }
            };

            // Back Bars Pass (behind normal bars)
            if (config.backBars && backBarRects) {
                const backAlpha = Math.max(0, Math.min(1, (config.backBarsOpacity ?? 50) / 100));
                renderBarSet(backBarRects, backVolume, backAlpha);
            }

            // Foreground Bars Pass
            renderBarSet(barRects, avgNormalizedVolume, 1);

            // CRT Scanlines Pass (controlled by `scanlines` toggle and `scanlineScale` slider)
            if (config.scanlines) {
                const stepPx = Math.max(2, Math.round(config.scanlineScale || 4));
                const lineAlpha = 0.06 + avgNormalizedVolume * 0.05;
                ctx.save();
                ctx.shadowBlur = 0;
                ctx.shadowColor = 'transparent';
                ctx.fillStyle = `rgba(0, 0, 0, ${lineAlpha})`;
                for (let sy = 0; sy < canvas.height; sy += stepPx) {
                    ctx.fillRect(0, sy, canvas.width, Math.max(1, Math.floor(stepPx * 0.35)));
                }
                ctx.restore();
            }

            animationId = requestAnimationFrame(renderLoop);
        };
        animationId = requestAnimationFrame(renderLoop);
        return () => {
            cancelAnimationFrame(animationId);
            Spicetify.Player.removeEventListener("songchange", onSongChange);
        };
    }, [config]);

    const renderSlider = (label, key, min, max, step, isInteger, suffix = "") => {
        const value = config[key] ?? 0;
        return React.createElement(React.Fragment, { key },
                                   React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11px' } },
                                                       React.createElement('label', null, label),
                                                       React.createElement('span', { style: { color: '#ffffff', opacity: 0.85 } }, `${isInteger ? value : value.toFixed(1)}${suffix}`)
                                   ),
                                   React.createElement('input', {
                                       type: 'range', min, max, step, value,
                                       style: { width: '100%', cursor: 'pointer', accentColor: topColorHex },
                                       onChange: (e) => setConfig({ ...config, [key]: parseFloat(e.target.value) })
                                   })
        );
    };

    // --- RENDER SETTINGS UI ---
    return React.createElement('div', {
        style: {
            width: '100%',
            height: '100%',
            position: 'absolute',
            top: 0,
            left: 0,
            overflow: 'hidden',
            backgroundColor: config.bgVisible ? (config.hexBg || '#000000') : 'transparent'
        }
    },
    React.createElement('canvas', { ref: canvasRef, style: { display: 'block' } }),
                               React.createElement('div', {
                                   className: 'wavevisualizerplus-settings-panel',
                                   style: {
                                       position: 'absolute', top: '20px', right: '20px', padding: '15px', background: 'rgba(0,0,0,0.92)', borderRadius: '10px', color: '#ffffff',
                                                   display: 'flex', flexDirection: 'column', gap: '8px', opacity: '0.0', transition: 'opacity 0.3s', zIndex: 1000,
                                                   width: '240px', maxHeight: '85vh', overflowY: 'auto', boxShadow: '0 4px 15px rgba(0,0,0,0.5)', border: '1px solid rgba(255,255,255,0.1)', pointerEvents: 'auto'
                                   },
                                   onMouseEnter: (e) => e.currentTarget.style.opacity = '1',
                                                   onMouseLeave: (e) => e.currentTarget.style.opacity = '0.0'
                               },
                               React.createElement('span', { style: { fontWeight: 'bold', fontSize: '14px', marginBottom: '4px', textAlign: 'center', color: topColorHex } }, "VISUALIZER SETTINGS"),

                                                   // --- DIRECTION & TOGGLES SECTION ---
                                                   React.createElement('div', { style: { borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '8px', marginBottom: '4px', display: 'flex', flexDirection: 'column', gap: '6px' } },
                                                                       React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11px' } },
                                                                                           React.createElement('label', { style: { fontWeight: 'bold' } }, "Direction"),
                                                                                           React.createElement('select', {
                                                                                               value: config.direction,
                                                                                               style: { background: '#1e1e1e', color: '#ffffff', border: '1px solid rgba(255,255,255,0.2)', borderRadius: '4px', padding: '2px 4px', fontSize: '11px', cursor: 'pointer' },
                                                                                                               onChange: (e) => setConfig({ ...config, direction: e.target.value })
                                                                                           },
                                                                                           React.createElement('option', { value: "bottom-top" }, "Bottom -> Top"),
                                                                                                               React.createElement('option', { value: "top-bottom" }, "Top -> Bottom"),
                                                                                                               React.createElement('option', { value: "left-right" }, "Left -> Right"),
                                                                                                               React.createElement('option', { value: "right-left" }, "Right -> Left")
                                                                                           )
                                                                       ),
                                                                       React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
                                                                                           React.createElement('label', { style: { fontSize: '11px', fontWeight: 'bold' } }, "Background"),
                                                                                           React.createElement('input', { type: 'checkbox', checked: config.bgVisible, onChange: (e) => setConfig({ ...config, bgVisible: e.target.checked }) })
                                                                       ),
                                                                       config.bgVisible && React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
                                                                                                               React.createElement('label', { style: { fontSize: '11px' } }, "Color (Background)"),
                                                                                                               React.createElement('input', { type: 'color', value: config.hexBg, style: { width: '40px', height: '20px', border: 'none', padding: '0', background: 'none', cursor: 'pointer' }, onChange: (e) => setConfig({ ...config, hexBg: e.target.value }) })
                                                                       ),
                                                                       React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
                                                                                           React.createElement('label', { style: { fontSize: '11px', fontWeight: 'bold' } }, "Back Bars"),
                                                                                           React.createElement('input', { type: 'checkbox', checked: config.backBars, onChange: (e) => setConfig({ ...config, backBars: e.target.checked }) })
                                                                       ),
                                                                       React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
                                                                                           React.createElement('label', { style: { fontSize: '11px', fontWeight: 'bold' } }, "CRT Scanlines"),
                                                                                           React.createElement('input', { type: 'checkbox', checked: config.scanlines, onChange: (e) => setConfig({ ...config, scanlines: e.target.checked }) })
                                                                       ),
                                                                       React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
                                                                                           React.createElement('label', { style: { fontSize: '11px', fontWeight: 'bold' } }, "Bar Outline"),
                                                                                           React.createElement('input', { type: 'checkbox', checked: config.outline, onChange: (e) => setConfig({ ...config, outline: e.target.checked }) })
                                                                       ),
                                                                       React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
                                                                                           React.createElement('label', { style: { fontSize: '11px', fontWeight: 'bold' } }, "Manual Color Mode"),
                                                                                           React.createElement('input', { type: 'checkbox', checked: config.manual, onChange: (e) => setConfig({ ...config, manual: e.target.checked }) })
                                                                       ),
                                                                       config.manual && React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '5px', marginTop: '4px', paddingTop: '4px', borderTop: '1px dashed rgba(255,255,255,0.1)' } },
                                                                                                            React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
                                                                                                                                React.createElement('label', { style: { fontSize: '11px' } }, "Color (Bottom)"),
                                                                                                                                React.createElement('input', { type: 'color', value: config.hexBot, style: { width: '40px', height: '20px', border: 'none', padding: '0', background: 'none', cursor: 'pointer' }, onChange: (e) => setConfig({ ...config, hexBot: e.target.value }) })
                                                                                                            ),
                                                                                                            React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
                                                                                                                                React.createElement('label', { style: { fontSize: '11px' } }, "Color (Top)"),
                                                                                                                                React.createElement('input', { type: 'color', value: config.hexTop, style: { width: '40px', height: '20px', border: 'none', padding: '0', background: 'none', cursor: 'pointer' }, onChange: (e) => setConfig({ ...config, hexTop: e.target.value }) })
                                                                                                            ),
                                                                                                            React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
                                                                                                                                React.createElement('label', { style: { fontSize: '11px' } }, "Auto Outline Avg"),
                                                                                                                                React.createElement('input', {
                                                                                                                                    type: 'checkbox',
                                                                                                                                    checked: config.outlineAuto,
                                                                                                                                    onChange: (e) => {
                                                                                                                                        const nextAuto = e.target.checked;
                                                                                                                                        const avgHex = rgbToHex(averageRgb(hexToRgb(config.hexBot) || { r: 30, g: 215, b: 96 }, hexToRgb(config.hexTop) || { r: 255, g: 255, b: 255 }));
                                                                                                                                        setConfig({ ...config, outlineAuto: nextAuto, hexOutline: nextAuto ? avgHex : config.hexOutline });
                                                                                                                                    }
                                                                                                                                })
                                                                                                            ),
                                                                                                            React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
                                                                                                                                React.createElement('label', { style: { fontSize: '11px' } }, "Color (Outline)"),
                                                                                                                                React.createElement('input', {
                                                                                                                                    type: 'color',
                                                                                                                                    value: config.outlineAuto
                                                                                                                                    ? rgbToHex(averageRgb(hexToRgb(config.hexBot) || { r: 30, g: 215, b: 96 }, hexToRgb(config.hexTop) || { r: 255, g: 255, b: 255 }))
                                                                                                                                    : config.hexOutline,
                                                                                                                                    style: { width: '40px', height: '20px', border: 'none', padding: '0', background: 'none', cursor: 'pointer' },
                                                                                                                                    onChange: (e) => setConfig({ ...config, outlineAuto: false, hexOutline: e.target.value })
                                                                                                                                })
                                                                                                            )
                                                                       )
                                                   ),

                                                   // --- MAIN SLIDERS SECTION ---
                                                   [
                                                       "Friction",
                                                   "Tension",
                                                   "Delay",
                                                   "Back Bars Delay",
                                                   "Back Bars Opacity",
                                                   "Sensitivity",
                                                   "Bars",
                                                   "Corner Radius",
                                                   "Outline Thickness",
                                                   "Brightness Boost",
                                                   "Neon",
                                                   "CRT Scanline Scale"
                                                   ].map((label, idx) => {
                                                       const keys = [
                                                           "friction",
                                                           "tension",
                                                           "delay",
                                                           "backBarsDelay",
                                                           "backBarsOpacity",
                                                           "sensitivity",
                                                           "bars",
                                                           "cornerRadius",
                                                           "outlineWidth",
                                                           "brightness",
                                                           "neon",
                                                           "scanlineScale"
                                                       ];
                                                       const key = keys[idx];

                                                       let min = 0.5, max = 0.95, step = 0.01;
                                                       if (key === "tension") { min = 0.02; max = 0.3; }
                                                       else if (key === "delay" || key === "backBarsDelay") { min = -300; max = 300; step = 1; }
                                                       else if (key === "backBarsOpacity") { min = 0; max = 100; step = 1; }
                                                       else if (key === "sensitivity") { min = 0.5; max = 2.5; }
                                                       else if (key === "bars") { min = 20; max = 150; step = 1; }
                                                       else if (key === "cornerRadius") { min = 0; max = 24; step = 1; }
                                                       else if (key === "outlineWidth") { min = 0.5; max = 6; step = 0.5; }
                                                       else if (key === "brightness") { min = 0; max = 255; step = 5; }
                                                       else if (key === "neon") { min = 1; max = 300; step = 1; }
                                                       else if (key === "scanlineScale") { min = 2; max = 16; step = 1; }

                                                       const isInteger = ["delay", "backBarsDelay", "backBarsOpacity", "bars", "cornerRadius", "brightness", "neon", "scanlineScale"].includes(key);
                                                       const suffix = (key === "delay" || key === "backBarsDelay")
                                                       ? "ms"
                                                       : (key === "backBarsOpacity" ? "%" : (key === "scanlineScale" ? "px" : ""));

                                                       return renderSlider(label, key, min, max, step, isInteger, suffix);
                                                   }),

                                                   // --- COLOR SENSITIVITY DROPDOWN ---
                                                   React.createElement('details', {
                                                       style: {
                                                           marginTop: '4px',
                                                           paddingTop: '6px',
                                                           borderTop: '1px solid rgba(255,255,255,0.1)',
                                                                       fontSize: '11px'
                                                       }
                                                   },
                                                   React.createElement('summary', {
                                                       style: {
                                                           cursor: 'pointer',
                                                           fontWeight: 'bold',
                                                           color: topColorHex,
                                                           userSelect: 'none',
                                                           marginBottom: '6px'
                                                       }
                                                   }, "Color Sensitivity"),
                                                   React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
                                                                       renderSlider("Color Avg Sens", "colorAvgSens", 15, 180, 1, true, ""),
                                                                       renderSlider("White Distance Sens", "whiteDistSens", 0, 200, 1, true, ""),
                                                                       renderSlider("White Cover Threshold", "whiteCoverThreshold", 0, 100, 1, true, "%")
                                                   )
                                                   )
                               )
    );
}

let render = () => React.createElement(WaveVisualizerPlus);
