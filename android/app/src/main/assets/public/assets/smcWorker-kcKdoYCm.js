(function() {
	// src/chart/smc.ts
	var LegTracker = class {
		constructor(size) {
			this.leg = 0;
			this.high = {
				level: NaN,
				lastLevel: NaN,
				crossed: false,
				crossedBarIndex: -1,
				barIndex: -1,
				time: NaN,
				lastTime: NaN
			};
			this.low = {
				level: NaN,
				lastLevel: NaN,
				crossed: false,
				crossedBarIndex: -1,
				barIndex: -1,
				time: NaN,
				lastTime: NaN
			};
			this.hist = [];
			this.totalPivots = 0;
			this.size = Math.max(1, Math.floor(size));
		}
		update(i, h, l, ts) {
			const s = this.size;
			if (i < s) return;
			const prev = this.leg;
			let maxAfter = -Infinity;
			let minAfter = Infinity;
			for (let k = i - s + 1; k <= i; k += 1) {
				if (h[k] > maxAfter) maxAfter = h[k];
				if (l[k] < minAfter) minAfter = l[k];
			}
			const isPivotHigh = h[i - s] > maxAfter;
			const isPivotLow = l[i - s] < minAfter;
			if (isPivotHigh) this.leg = 0;
			else if (isPivotLow) this.leg = 1;
			const change = this.leg - prev;
			const registerLow = change === 1 || isPivotLow && !isPivotHigh && this.low.crossed && this.low.crossedBarIndex >= 0 && i - s >= this.low.crossedBarIndex;
			const registerHigh = change === -1 || isPivotHigh && this.high.crossed && this.high.crossedBarIndex >= 0 && i - s >= this.high.crossedBarIndex;
			if (registerLow) {
				this.low.lastLevel = this.low.level;
				this.low.lastTime = this.low.time;
				this.low.level = l[i - s];
				this.low.time = ts[i - s];
				this.low.crossed = false;
				this.low.crossedBarIndex = -1;
				this.low.barIndex = i - s;
				this.hist.push({
					kind: "low",
					barIndex: i - s,
					time: ts[i - s],
					price: l[i - s]
				});
				if (this.hist.length > 12) this.hist.shift();
				this.totalPivots += 1;
			} else if (registerHigh) {
				this.high.lastLevel = this.high.level;
				this.high.lastTime = this.high.time;
				this.high.level = h[i - s];
				this.high.time = ts[i - s];
				this.high.crossed = false;
				this.high.crossedBarIndex = -1;
				this.high.barIndex = i - s;
				this.hist.push({
					kind: "high",
					barIndex: i - s,
					time: ts[i - s],
					price: h[i - s]
				});
				if (this.hist.length > 12) this.hist.shift();
				this.totalPivots += 1;
			}
		}
	};
	function computeTrueRange(h, l, c) {
		const n = h.length;
		const tr = new Float64Array(n);
		if (n === 0) return tr;
		tr[0] = h[0] - l[0];
		for (let i = 1; i < n; i += 1) {
			const hl = h[i] - l[i];
			const hc = Math.abs(h[i] - c[i - 1]);
			const lc = Math.abs(l[i] - c[i - 1]);
			tr[i] = Math.max(hl, hc, lc);
		}
		return tr;
	}
	function computeWilderRma(x, length) {
		const n = x.length;
		const out = new Float64Array(n);
		out.fill(NaN);
		if (length < 1 || n < length) return out;
		let sum = 0;
		for (let i = 0; i < length; i += 1) sum += x[i];
		let v = sum / length;
		out[length - 1] = v;
		for (let k = length; k < n; k += 1) {
			v = (v * (length - 1) + x[k]) / length;
			out[k] = v;
		}
		return out;
	}
	/** Exact Wilder RSI matching smc.py rsi_wilder(c, length=14). */
	function computeWilderRsi(c, length = 14) {
		const n = c.length;
		const out = new Float64Array(n);
		out.fill(NaN);
		if (length < 1 || n <= length) return out;
		let sumGain = 0;
		let sumLoss = 0;
		for (let k = 0; k < length; k += 1) {
			const d = c[k + 1] - c[k];
			if (d > 0) sumGain += d;
			else if (d < 0) sumLoss += -d;
		}
		let ag = sumGain / length;
		let al = sumLoss / length;
		const toRsi = (g, l) => l === 0 ? 100 : g === 0 ? 0 : 100 - 100 / (1 + g / l);
		out[length] = toRsi(ag, al);
		for (let k = length; k < n - 1; k += 1) {
			const d = c[k + 1] - c[k];
			const gain = d > 0 ? d : 0;
			const loss = d < 0 ? -d : 0;
			ag = (ag * (length - 1) + gain) / length;
			al = (al * (length - 1) + loss) / length;
			out[k + 1] = toRsi(ag, al);
		}
		return out;
	}
	/**
	* Canonical ICT Change in State of Delivery (CISD) detector:
	* - Tracks continuous directional delivery runs (consecutive down-close candles for Bullish CISD,
	*   consecutive up-close candles for Bearish CISD), anchoring at the FIRST candle's open price.
	* - Filters out noisy 1-candle inside pullbacks (requires >= 2 consecutive delivery candles, or a
	*   single dominant manipulation expansion candle >= 0.75 ATR hitting a fresh 3-bar extreme/sweep).
	* - Requires meaningful delivery travel (>= 0.65 ATR), a decisive body close beyond the delivery
	*   origin open (wicks never count), freshness (<= 16 bars), and a genuine state flip, sweep, or
	*   deep counter-delivery leg so existing trends never spam repeat CISD alerts.
	*/
	function detectCisdLevels(ts, o, h, l, c, atrMeasure, cmr, sweepCandidates) {
		const n = c.length;
		const levels = [];
		const items = [];
		const getAtr = (idx) => {
			const v = atrMeasure[idx];
			if (Number.isFinite(v) && v > 0) return v;
			const cmrVal = cmr[idx];
			return Number.isFinite(cmrVal) && cmrVal > 0 ? cmrVal : 0;
		};
		const hasSweepInWindow = (dir, fromIdx, toIdx) => {
			const start = Math.max(0, fromIdx - 2);
			for (let k = sweepCandidates.length - 1; k >= 0; k -= 1) {
				const cand = sweepCandidates[k];
				if (cand.barIndex < start) break;
				if (cand.direction !== dir || cand.barIndex > toIdx) continue;
				if (cand.strictLs) return true;
				if (dir === "bullish" ? c[toIdx] > cand.level : c[toIdx] < cand.level) return true;
			}
			return false;
		};
		const recentExtreme = (kind, idx) => {
			const from = Math.max(0, idx - 3);
			let ext = kind === "low" ? Infinity : -Infinity;
			for (let k = from; k < idx; k += 1) if (kind === "low") {
				if (l[k] < ext) ext = l[k];
			} else if (h[k] > ext) ext = h[k];
			return ext;
		};
		let bearSeqOpen = NaN;
		let bearSeqStartIdx = -1;
		let bearLastBarIdx = -1;
		let bearRunLen = 0;
		let bearRunLow = Infinity;
		let bearSeqUsed = true;
		let bullSeqOpen = NaN;
		let bullSeqStartIdx = -1;
		let bullLastBarIdx = -1;
		let bullRunLen = 0;
		let bullRunHigh = -Infinity;
		let bullSeqUsed = true;
		let lastCisdDir = null;
		let lastBullCisdLow = Infinity;
		let lastBearCisdHigh = -Infinity;
		for (let i = 0; i < n; i += 1) {
			const isBear = c[i] < o[i];
			const isBull = c[i] > o[i];
			const barRange = Math.max(h[i] - l[i], 1e-12);
			const barBody = Math.abs(c[i] - o[i]);
			const bodyRatio = barBody / barRange;
			const curAtr = getAtr(i);
			if (!bearSeqUsed && !Number.isNaN(bearSeqOpen)) {
				if (i - bearLastBarIdx > 16) bearSeqUsed = true;
				else if (isBull && c[i] > bearSeqOpen) {
					const travel = bearSeqOpen - Math.min(bearRunLow, l[i]);
					const minConfirmBodyOk = bodyRatio >= .25 && (curAtr <= 0 || barBody >= curAtr * .25);
					const startIdx = bearSeqStartIdx >= 0 ? bearSeqStartIdx : Math.max(0, i - 1);
					const sweptLow = hasSweepInWindow("bullish", startIdx, i);
					let singleBarQualified = false;
					if (bearRunLen === 1) {
						const dBody = Math.abs(o[startIdx] - c[startIdx]);
						const dRange = Math.max(h[startIdx] - l[startIdx], 1e-12);
						const prevLow = recentExtreme("low", startIdx);
						singleBarQualified = dBody / dRange >= .45 && (curAtr <= 0 || dBody >= curAtr * .75) && (sweptLow || l[startIdx] <= prevLow);
					}
					const runQualified = bearRunLen >= 2 || singleBarQualified;
					const travelOk = curAtr <= 0 || travel >= curAtr * .65;
					const isStateFlipOrSignificantLeg = lastCisdDir !== "bullish" || sweptLow || bearRunLow < lastBullCisdLow || curAtr <= 0 || travel >= curAtr * 1.2;
					if (minConfirmBodyOk && runQualified && travelOk && isStateFlipOrSignificantLeg) {
						const startTime = ts[startIdx];
						levels.push({
							id: `cisd-bull-${ts[i]}-${i}`,
							direction: "bull",
							price: bearSeqOpen,
							barIndex: i,
							startTime,
							time: ts[i]
						});
						items.push({
							deliveryStartIdx: startIdx,
							event: {
								barIndex: i,
								time: ts[i],
								event: "cisd",
								direction: "bullish",
								level: bearSeqOpen
							}
						});
						bearSeqUsed = true;
						lastCisdDir = "bullish";
						lastBullCisdLow = Math.min(bearRunLow, l[i]);
					}
				}
			}
			if (!bullSeqUsed && !Number.isNaN(bullSeqOpen)) {
				if (i - bullLastBarIdx > 16) bullSeqUsed = true;
				else if (isBear && c[i] < bullSeqOpen) {
					const travel = Math.max(bullRunHigh, h[i]) - bullSeqOpen;
					const minConfirmBodyOk = bodyRatio >= .25 && (curAtr <= 0 || barBody >= curAtr * .25);
					const startIdx = bullSeqStartIdx >= 0 ? bullSeqStartIdx : Math.max(0, i - 1);
					const sweptHigh = hasSweepInWindow("bearish", startIdx, i);
					let singleBarQualified = false;
					if (bullRunLen === 1) {
						const uBody = Math.abs(c[startIdx] - o[startIdx]);
						const uRange = Math.max(h[startIdx] - l[startIdx], 1e-12);
						const prevHigh = recentExtreme("high", startIdx);
						singleBarQualified = uBody / uRange >= .45 && (curAtr <= 0 || uBody >= curAtr * .75) && (sweptHigh || h[startIdx] >= prevHigh);
					}
					const runQualified = bullRunLen >= 2 || singleBarQualified;
					const travelOk = curAtr <= 0 || travel >= curAtr * .65;
					const isStateFlipOrSignificantLeg = lastCisdDir !== "bearish" || sweptHigh || bullRunHigh > lastBearCisdHigh || curAtr <= 0 || travel >= curAtr * 1.2;
					if (minConfirmBodyOk && runQualified && travelOk && isStateFlipOrSignificantLeg) {
						const startTime = ts[startIdx];
						levels.push({
							id: `cisd-bear-${ts[i]}-${i}`,
							direction: "bear",
							price: bullSeqOpen,
							barIndex: i,
							startTime,
							time: ts[i]
						});
						items.push({
							deliveryStartIdx: startIdx,
							event: {
								barIndex: i,
								time: ts[i],
								event: "cisd",
								direction: "bearish",
								level: bullSeqOpen
							}
						});
						bullSeqUsed = true;
						lastCisdDir = "bearish";
						lastBearCisdHigh = Math.max(bullRunHigh, h[i]);
					}
				}
			}
			if (isBear) {
				if (!bearSeqUsed && (bearLastBarIdx === i - 1 || i >= 2 && c[i - 1] === o[i - 1] && bearLastBarIdx === i - 2)) {
					bearRunLen += 1;
					bearLastBarIdx = i;
					if (l[i] < bearRunLow) bearRunLow = l[i];
				} else if (!(!bearSeqUsed && bearRunLen >= 2 && i - bearLastBarIdx <= 4 && l[i] >= bearRunLow && o[i] < bearSeqOpen)) {
					bearSeqOpen = o[i];
					bearSeqStartIdx = i;
					bearLastBarIdx = i;
					bearRunLen = 1;
					bearRunLow = l[i];
					bearSeqUsed = false;
				}
			} else if (isBull) {
				if (!bullSeqUsed && (bullLastBarIdx === i - 1 || i >= 2 && c[i - 1] === o[i - 1] && bullLastBarIdx === i - 2)) {
					bullRunLen += 1;
					bullLastBarIdx = i;
					if (h[i] > bullRunHigh) bullRunHigh = h[i];
				} else if (!(!bullSeqUsed && bullRunLen >= 2 && i - bullLastBarIdx <= 4 && h[i] <= bullRunHigh && o[i] > bullSeqOpen)) {
					bullSeqOpen = o[i];
					bullSeqStartIdx = i;
					bullLastBarIdx = i;
					bullRunLen = 1;
					bullRunHigh = h[i];
					bullSeqUsed = false;
				}
			}
		}
		return {
			levels: levels.slice(-8),
			items
		};
	}
	/** Compute active OTE (61.8%–79%) zone on the final bar, matching smc.py _analyze_htf lines 783–815. */
	function computeActiveOteZone(ts, h, l, swing, internal, oteLow, oteHigh) {
		const n = ts.length;
		if (n < 4) return null;
		const k = n - 1;
		const candidates = [{
			trk: swing,
			source: "swing"
		}, {
			trk: internal,
			source: "internal"
		}];
		for (const { trk, source } of candidates) {
			const hp = trk.high;
			const lp = trk.low;
			if (hp.barIndex < 0 || lp.barIndex < 0 || k <= Math.max(hp.barIndex, lp.barIndex)) continue;
			const bull = lp.barIndex < hp.barIndex;
			let eIdx;
			let ePx;
			let sPx;
			let valid;
			if (bull) {
				eIdx = hp.barIndex;
				ePx = h[hp.barIndex];
				let minLow = l[hp.barIndex];
				for (let j = hp.barIndex + 1; j <= k; j += 1) {
					if (h[j] > ePx) {
						ePx = h[j];
						eIdx = j;
					}
					if (l[j] < minLow) minLow = l[j];
				}
				sPx = lp.level;
				valid = minLow >= sPx;
			} else {
				eIdx = lp.barIndex;
				ePx = l[lp.barIndex];
				let maxHigh = h[lp.barIndex];
				for (let j = lp.barIndex + 1; j <= k; j += 1) {
					if (l[j] < ePx) {
						ePx = l[j];
						eIdx = j;
					}
					if (h[j] > maxHigh) maxHigh = h[j];
				}
				sPx = hp.level;
				valid = maxHigh <= sPx;
			}
			const rng = Math.abs(ePx - sPx);
			if (valid && rng > 0 && eIdx < k) {
				if (bull) return {
					direction: "bull",
					top: ePx - oteLow * rng,
					bottom: ePx - oteHigh * rng,
					waveStart: sPx,
					waveEnd: ePx,
					startTime: ts[eIdx],
					endTime: ts[k],
					source
				};
				const zLo = ePx + oteLow * rng;
				return {
					direction: "bear",
					top: ePx + oteHigh * rng,
					bottom: zLo,
					waveStart: sPx,
					waveEnd: ePx,
					startTime: ts[eIdx],
					endTime: ts[k],
					source
				};
			}
			break;
		}
		return null;
	}
	function computeSmcAnalysis(klines, periodLevels = [], options = {}) {
		const n = klines.length;
		if (n < 16) return {
			bias: "Neutral",
			internalBias: "Neutral",
			structureBreaks: [],
			swingLabels: [],
			strongWeakLevels: [],
			orderBlocks: [],
			swingOrderBlocks: [],
			invalidatedOrderBlocks: [],
			fvgs: [],
			equalLevels: [],
			periodLevels,
			cisdLevels: [],
			oteZone: null,
			premiumDiscountZones: null,
			liquiditySweeps: [],
			threeDrives: [],
			barBiases: new Array(n).fill(0),
			events: []
		};
		const mode = options.mode === "present" ? "present" : "historical";
		const reqInt = Math.max(2, Math.floor(options.internalLen ?? 5));
		const reqSwg = Math.max(reqInt + 1, Math.floor(options.swingLen ?? 50));
		const effInt = Math.min(reqInt, Math.max(2, Math.floor(n / 6)));
		const effSwg = n < reqSwg * 2 ? Math.min(reqSwg, Math.max(effInt + 1, Math.floor(n / 4))) : reqSwg;
		const reqEq = Math.max(1, Math.floor(options.equalLen ?? 3));
		const effEq = Math.min(reqEq, Math.max(1, Math.floor(n / 8)));
		const internalFilterConfluence = options.internalFilterConfluence ?? false;
		const fvgAuto = options.fvgAuto ?? false;
		const fvgExtend = Math.max(0, Math.min(40, Math.floor(options.fvgExtend ?? 10)));
		const obCount = Math.max(1, Math.min(20, Math.floor(options.obCount ?? 5)));
		const swingObCount = Math.max(1, Math.min(20, Math.floor(options.swingObCount ?? 5)));
		const obFilter = options.obFilter ?? "atr";
		const obMitigation = options.obMitigation === "close" ? "close" : "highlow";
		const obTapMode = options.obTapMode ?? "hold";
		const equalThreshold = Math.max(0, Math.min(1, options.equalThreshold ?? .1));
		const eqTolPct = options.eqTolPct ?? .0015;
		const oteLow = options.oteLow ?? .618;
		const oteHigh = options.oteHigh ?? .79;
		const threeLen = Math.max(2, Math.floor(options.threeLen ?? 5));
		const rsiLen = Math.max(2, Math.floor(options.rsiLen ?? 14));
		const ts = new Float64Array(n);
		const o = new Float64Array(n);
		const h = new Float64Array(n);
		const l = new Float64Array(n);
		const c = new Float64Array(n);
		for (let i = 0; i < n; i += 1) {
			ts[i] = klines[i].time;
			o[i] = klines[i].open;
			h[i] = klines[i].high;
			l[i] = klines[i].low;
			c[i] = klines[i].close;
		}
		const tr = computeTrueRange(h, l, c);
		const cmr = new Float64Array(n);
		cmr[0] = tr[0];
		let cumTr = tr[0];
		for (let i = 1; i < n; i += 1) {
			cumTr += tr[i];
			cmr[i] = cumTr / i;
		}
		const atrMeasure = computeWilderRma(tr, n >= 200 ? 200 : Math.max(14, Math.floor(n / 2)));
		const vol = obFilter === "cmr" ? cmr : atrMeasure;
		const parsedHigh = new Float64Array(n);
		const parsedLow = new Float64Array(n);
		for (let i = 0; i < n; i += 1) {
			const v = !Number.isNaN(vol[i]) ? vol[i] : cmr[i];
			const hv = !Number.isNaN(v) && h[i] - l[i] >= 2 * v;
			parsedHigh[i] = hv ? l[i] : h[i];
			parsedLow[i] = hv ? h[i] : l[i];
		}
		const rsi = computeWilderRsi(c, rsiLen);
		const swing = new LegTracker(effSwg);
		const internal = new LegTracker(effInt);
		const equalTracker = new LegTracker(effEq);
		const td = new LegTracker(Math.min(threeLen, Math.max(2, Math.floor(n / 8))));
		let tdSeenPivots = 0;
		let swingBiasNum = 0;
		let internalBiasNum = 0;
		let afterChochSwing = false;
		let afterChochInternal = false;
		const swingBreaks = [];
		const internalBreaks = [];
		const swingLabels = [];
		const activeInternalObs = [];
		const activeSwingObs = [];
		const wickMitigatedObs = [];
		const invalidatedObs = [];
		const activeFvgs = [];
		const mitigatedFvgs = [];
		const equalLevels = [];
		const liquiditySweeps = [];
		const threeDrives = [];
		const barBiases = new Array(n).fill(0);
		const events = [];
		const localHighPools = [];
		const localLowPools = [];
		const sweepCandidates = [];
		const sweptPeriodHighKeys = /* @__PURE__ */ new Set();
		const sweptPeriodLowKeys = /* @__PURE__ */ new Set();
		let trailingTop = h[0];
		let trailingTopTime = ts[0];
		let trailingBottom = l[0];
		let trailingBottomTime = ts[0];
		let cumDelta = 0;
		const storeOb = (i, pivot, tier, direction, origin) => {
			const a = pivot.barIndex;
			if (a < 0 || a >= i) return;
			let idx = a;
			if (direction === "bull") {
				let minVal = parsedLow[a];
				for (let k = a + 1; k < i; k += 1) if (parsedLow[k] < minVal) {
					minVal = parsedLow[k];
					idx = k;
				}
			} else {
				let maxVal = parsedHigh[a];
				for (let k = a + 1; k < i; k += 1) if (parsedHigh[k] > maxVal) {
					maxVal = parsedHigh[k];
					idx = k;
				}
			}
			const target = tier === "swing" ? activeSwingObs : activeInternalObs;
			target.unshift({
				id: `ob-${tier}-${direction}-${origin}-${ts[idx]}-${i}`,
				tier,
				direction,
				top: h[idx],
				bottom: l[idx],
				formedIdx: i,
				barIdx: idx,
				startTime: ts[idx],
				origin,
				tapped: false,
				mitigatedTime: null,
				invalidated: false,
				invalidatedTime: null
			});
			if (target.length > 100) target.length = 100;
		};
		const checkStructure = (i, tier, trk, extraHighOk, extraLowOk, drawHighLine = true, drawLowLine = true) => {
			const pHigh = trk.high;
			if (!Number.isNaN(pHigh.level) && !pHigh.crossed && extraHighOk && c[i] > pHigh.level) {
				const isChoch = (tier === "swing" ? swingBiasNum : internalBiasNum) === -1;
				const kind = isChoch ? "CHoCH" : "BOS";
				const tag = isChoch ? "choch" : "bos";
				pHigh.crossed = true;
				pHigh.crossedBarIndex = i;
				if (tier === "swing") swingBiasNum = 1;
				else internalBiasNum = 1;
				let isFirstBos = false;
				if (isChoch) {
					if (tier === "swing") afterChochSwing = true;
					else afterChochInternal = true;
				} else if (tier === "swing" ? afterChochSwing : afterChochInternal) {
					if (tier === "swing") afterChochSwing = false;
					else afterChochInternal = false;
					isFirstBos = true;
					events.push({
						barIndex: i,
						time: ts[i],
						event: tier === "swing" ? "swing_bos_first" : "internal_bos_first",
						direction: "bullish",
						level: pHigh.level
					});
				}
				if (drawHighLine || isFirstBos) {
					const pivotTime = pHigh.barIndex >= 0 ? ts[pHigh.barIndex] : ts[Math.max(0, i - trk.size)];
					const brk = {
						id: `${tier}-bull-${pivotTime}-${ts[i]}`,
						tier,
						kind,
						direction: "bull",
						price: pHigh.level,
						startTime: pivotTime,
						endTime: ts[i],
						isFirstBos
					};
					if (tier === "swing") swingBreaks.push(brk);
					else internalBreaks.push(brk);
				}
				events.push({
					barIndex: i,
					time: ts[i],
					event: `${tier}_${tag}`,
					direction: "bullish",
					level: pHigh.level
				});
				storeOb(i, pHigh, tier, "bull", tag);
			}
			const pLow = trk.low;
			if (!Number.isNaN(pLow.level) && !pLow.crossed && extraLowOk && c[i] < pLow.level) {
				const isChoch = (tier === "swing" ? swingBiasNum : internalBiasNum) === 1;
				const kind = isChoch ? "CHoCH" : "BOS";
				const tag = isChoch ? "choch" : "bos";
				pLow.crossed = true;
				pLow.crossedBarIndex = i;
				if (tier === "swing") swingBiasNum = -1;
				else internalBiasNum = -1;
				let isFirstBos = false;
				if (isChoch) {
					if (tier === "swing") afterChochSwing = true;
					else afterChochInternal = true;
				} else if (tier === "swing" ? afterChochSwing : afterChochInternal) {
					if (tier === "swing") afterChochSwing = false;
					else afterChochInternal = false;
					isFirstBos = true;
					events.push({
						barIndex: i,
						time: ts[i],
						event: tier === "swing" ? "swing_bos_first" : "internal_bos_first",
						direction: "bearish",
						level: pLow.level
					});
				}
				if (drawLowLine || isFirstBos) {
					const pivotTime = pLow.barIndex >= 0 ? ts[pLow.barIndex] : ts[Math.max(0, i - trk.size)];
					const brk = {
						id: `${tier}-bear-${pivotTime}-${ts[i]}`,
						tier,
						kind,
						direction: "bear",
						price: pLow.level,
						startTime: pivotTime,
						endTime: ts[i],
						isFirstBos
					};
					if (tier === "swing") swingBreaks.push(brk);
					else internalBreaks.push(brk);
				}
				events.push({
					barIndex: i,
					time: ts[i],
					event: `${tier}_${tag}`,
					direction: "bearish",
					level: pLow.level
				});
				storeOb(i, pLow, tier, "bear", tag);
			}
		};
		for (let i = 0; i < n; i += 1) {
			const prevSwgHIdx = swing.high.barIndex;
			const prevSwgLIdx = swing.low.barIndex;
			const prevIntHIdx = internal.high.barIndex;
			const prevIntLIdx = internal.low.barIndex;
			const prevEqHIdx = equalTracker.high.barIndex;
			const prevEqLIdx = equalTracker.low.barIndex;
			swing.update(i, h, l, ts);
			internal.update(i, h, l, ts);
			equalTracker.update(i, h, l, ts);
			if (swing.high.barIndex !== prevSwgHIdx && swing.high.barIndex >= 0) {
				const idx = swing.high.barIndex;
				const lvl = swing.high.level;
				const prev = swing.high.lastLevel;
				const tag = !Number.isNaN(prev) && lvl > prev ? "HH" : Number.isNaN(prev) ? "HH" : "LH";
				swingLabels.push({
					id: `swg-lbl-h-${ts[idx]}`,
					tag,
					time: ts[idx],
					price: lvl,
					direction: "high"
				});
				trailingTop = lvl;
				trailingTopTime = ts[idx];
			}
			if (swing.low.barIndex !== prevSwgLIdx && swing.low.barIndex >= 0) {
				const idx = swing.low.barIndex;
				const lvl = swing.low.level;
				const prev = swing.low.lastLevel;
				const tag = !Number.isNaN(prev) && lvl < prev ? "LL" : "HL";
				swingLabels.push({
					id: `swg-lbl-l-${ts[idx]}`,
					tag,
					time: ts[idx],
					price: lvl,
					direction: "low"
				});
				trailingBottom = lvl;
				trailingBottomTime = ts[idx];
			}
			if (h[i] >= trailingTop) {
				trailingTop = h[i];
				trailingTopTime = ts[i];
			}
			if (l[i] <= trailingBottom) {
				trailingBottom = l[i];
				trailingBottomTime = ts[i];
			}
			if (internal.high.barIndex !== prevIntHIdx && internal.high.barIndex >= 0) {
				const idx = internal.high.barIndex;
				localHighPools.push({
					price: h[idx],
					time: ts[idx],
					barIdx: idx,
					resolved: false
				});
				if (localHighPools.length > 24) localHighPools.shift();
			}
			if (swing.high.barIndex !== prevSwgHIdx && swing.high.barIndex >= 0) {
				const idx = swing.high.barIndex;
				if (!localHighPools.some((p) => p.barIdx === idx)) {
					localHighPools.push({
						price: h[idx],
						time: ts[idx],
						barIdx: idx,
						resolved: false
					});
					if (localHighPools.length > 24) localHighPools.shift();
				}
			}
			if (internal.low.barIndex !== prevIntLIdx && internal.low.barIndex >= 0) {
				const idx = internal.low.barIndex;
				localLowPools.push({
					price: l[idx],
					time: ts[idx],
					barIdx: idx,
					resolved: false
				});
				if (localLowPools.length > 24) localLowPools.shift();
			}
			if (swing.low.barIndex !== prevSwgLIdx && swing.low.barIndex >= 0) {
				const idx = swing.low.barIndex;
				if (!localLowPools.some((p) => p.barIdx === idx)) {
					localLowPools.push({
						price: l[idx],
						time: ts[idx],
						barIdx: idx,
						resolved: false
					});
					if (localLowPools.length > 24) localLowPools.shift();
				}
			}
			const curAtr = !Number.isNaN(atrMeasure[i]) ? atrMeasure[i] : cmr[i];
			const barRange = h[i] - l[i];
			if (barRange > 0 && i >= 1) {
				const barBody = Math.abs(c[i] - o[i]);
				const barUpperWick = h[i] - Math.max(o[i], c[i]);
				const barLowerWick = Math.min(o[i], c[i]) - l[i];
				const minWickAtrOk = curAtr <= 0 || barRange >= curAtr * .22;
				let bestBearSweep = null;
				let bestBearPoolSweepPrice = null;
				for (const pool of localHighPools) {
					if (pool.resolved || pool.barIdx >= i) continue;
					if (h[i] > pool.price) {
						pool.resolved = true;
						if (bestBearPoolSweepPrice === null || pool.price > bestBearPoolSweepPrice) bestBearPoolSweepPrice = pool.price;
						if (minWickAtrOk && c[i] < pool.price && barUpperWick >= Math.max(barRange * .36, barBody * 1.1) && barUpperWick > barLowerWick && (!bestBearSweep || pool.price > bestBearSweep.price)) bestBearSweep = {
							price: pool.price,
							time: pool.time
						};
					}
				}
				if (bestBearSweep) {
					liquiditySweeps.push({
						id: `ls-bear-${bestBearSweep.time}-${ts[i]}`,
						direction: "bear",
						price: bestBearSweep.price,
						sweepExtreme: h[i],
						pivotTime: bestBearSweep.time,
						sweepTime: ts[i]
					});
					events.push({
						barIndex: i,
						time: ts[i],
						event: "liquidity_sweep",
						direction: "bearish",
						level: bestBearSweep.price
					});
					sweepCandidates.push({
						barIndex: i,
						direction: "bearish",
						level: bestBearSweep.price,
						strictLs: true,
						consumed: false
					});
				} else if (bestBearPoolSweepPrice !== null) sweepCandidates.push({
					barIndex: i,
					direction: "bearish",
					level: bestBearPoolSweepPrice,
					strictLs: false,
					consumed: false
				});
				let bestBullSweep = null;
				let bestBullPoolSweepPrice = null;
				for (const pool of localLowPools) {
					if (pool.resolved || pool.barIdx >= i) continue;
					if (l[i] < pool.price) {
						pool.resolved = true;
						if (bestBullPoolSweepPrice === null || pool.price < bestBullPoolSweepPrice) bestBullPoolSweepPrice = pool.price;
						if (minWickAtrOk && c[i] > pool.price && barLowerWick >= Math.max(barRange * .36, barBody * 1.1) && barLowerWick > barUpperWick && (!bestBullSweep || pool.price < bestBullSweep.price)) bestBullSweep = {
							price: pool.price,
							time: pool.time
						};
					}
				}
				if (bestBullSweep) {
					liquiditySweeps.push({
						id: `ls-bull-${bestBullSweep.time}-${ts[i]}`,
						direction: "bull",
						price: bestBullSweep.price,
						sweepExtreme: l[i],
						pivotTime: bestBullSweep.time,
						sweepTime: ts[i]
					});
					events.push({
						barIndex: i,
						time: ts[i],
						event: "liquidity_sweep",
						direction: "bullish",
						level: bestBullSweep.price
					});
					sweepCandidates.push({
						barIndex: i,
						direction: "bullish",
						level: bestBullSweep.price,
						strictLs: true,
						consumed: false
					});
				} else if (bestBullPoolSweepPrice !== null) sweepCandidates.push({
					barIndex: i,
					direction: "bullish",
					level: bestBullPoolSweepPrice,
					strictLs: false,
					consumed: false
				});
				for (const pl of periodLevels) {
					if (!Number.isFinite(pl.price)) continue;
					const isHighLevel = pl.label === "PDH" || pl.label === "PWH" || pl.label === "PMH";
					const isLowLevel = pl.label === "PDL" || pl.label === "PWL" || pl.label === "PML";
					const pKey = `${pl.label}:${pl.price}`;
					if (isHighLevel && !sweptPeriodHighKeys.has(pKey) && h[i] > pl.price && h[i - 1] <= pl.price) {
						sweptPeriodHighKeys.add(pKey);
						sweepCandidates.push({
							barIndex: i,
							direction: "bearish",
							level: pl.price,
							strictLs: c[i] < pl.price,
							consumed: false
						});
					}
					if (isLowLevel && !sweptPeriodLowKeys.has(pKey) && l[i] < pl.price && l[i - 1] >= pl.price) {
						sweptPeriodLowKeys.add(pKey);
						sweepCandidates.push({
							barIndex: i,
							direction: "bullish",
							level: pl.price,
							strictLs: c[i] > pl.price,
							consumed: false
						});
					}
				}
			}
			if (equalTracker.high.barIndex !== prevEqHIdx && equalTracker.high.barIndex >= 0) {
				const currIdx = equalTracker.high.barIndex;
				const currLvl = equalTracker.high.level;
				const prevLvl = equalTracker.high.lastLevel;
				const prevTime = equalTracker.high.lastTime;
				const currTime = ts[currIdx];
				if (!Number.isNaN(prevLvl) && Number.isFinite(prevTime)) {
					const tol = curAtr > 0 ? equalThreshold * curAtr : Math.abs(prevLvl) * eqTolPct;
					if (Math.abs(prevLvl - currLvl) < tol) equalLevels.push({
						id: `eqh-${prevTime}-${currTime}`,
						kind: "EQH",
						price: currLvl,
						startPrice: prevLvl,
						endPrice: currLvl,
						startTime: prevTime,
						endTime: currTime
					});
				}
			}
			if (equalTracker.low.barIndex !== prevEqLIdx && equalTracker.low.barIndex >= 0) {
				const currIdx = equalTracker.low.barIndex;
				const currLvl = equalTracker.low.level;
				const prevLvl = equalTracker.low.lastLevel;
				const prevTime = equalTracker.low.lastTime;
				const currTime = ts[currIdx];
				if (!Number.isNaN(prevLvl) && Number.isFinite(prevTime)) {
					const tol = curAtr > 0 ? equalThreshold * curAtr : Math.abs(prevLvl) * eqTolPct;
					if (Math.abs(prevLvl - currLvl) < tol) equalLevels.push({
						id: `eql-${prevTime}-${currTime}`,
						kind: "EQL",
						price: currLvl,
						startPrice: prevLvl,
						endPrice: currLvl,
						startTime: prevTime,
						endTime: currTime
					});
				}
			}
			const bearMitSrc = obMitigation === "close" ? c[i] : h[i];
			const bullMitSrc = obMitigation === "close" ? c[i] : l[i];
			const checkLimit = Math.min(obCount, activeInternalObs.length);
			for (let k = 0; k < checkLimit; k += 1) {
				const ob = activeInternalObs[k];
				if (ob.tapped) continue;
				const hit = ob.direction === "bull" && l[i] <= ob.top || ob.direction === "bear" && h[i] >= ob.bottom;
				const broke = ob.direction === "bull" && bullMitSrc < ob.bottom || ob.direction === "bear" && bearMitSrc > ob.top;
				if (hit && !(broke && obTapMode === "hold")) {
					ob.tapped = true;
					const dir = ob.direction === "bull" ? "bullish" : "bearish";
					events.push({
						barIndex: i,
						time: ts[i],
						event: "internal_ob_tap",
						direction: dir,
						top: ob.top,
						bottom: ob.bottom
					});
					events.push({
						barIndex: i,
						time: ts[i],
						event: ob.origin === "choch" ? "internal_ob_tap_choch" : "internal_ob_tap_bos",
						direction: dir,
						top: ob.top,
						bottom: ob.bottom
					});
				}
			}
			for (let k = activeInternalObs.length - 1; k >= 0; k -= 1) {
				const ob = activeInternalObs[k];
				const closedBeyond = ob.direction === "bull" && c[i] < ob.bottom || ob.direction === "bear" && c[i] > ob.top;
				const broken = ob.direction === "bull" && bullMitSrc < ob.bottom || ob.direction === "bear" && bearMitSrc > ob.top;
				if (closedBeyond) {
					ob.mitigatedTime = ob.mitigatedTime ?? ts[i];
					ob.invalidated = true;
					ob.invalidatedTime = ts[i];
					invalidatedObs.push(ob);
					activeInternalObs.splice(k, 1);
				} else if (broken) {
					ob.mitigatedTime = ts[i];
					wickMitigatedObs.push(ob);
					if (wickMitigatedObs.length > 32) wickMitigatedObs.shift();
					activeInternalObs.splice(k, 1);
				}
			}
			for (let k = activeSwingObs.length - 1; k >= 0; k -= 1) {
				const ob = activeSwingObs[k];
				const closedBeyond = ob.direction === "bull" && c[i] < ob.bottom || ob.direction === "bear" && c[i] > ob.top;
				const broken = ob.direction === "bull" && bullMitSrc < ob.bottom || ob.direction === "bear" && bearMitSrc > ob.top;
				if (closedBeyond) {
					ob.mitigatedTime = ob.mitigatedTime ?? ts[i];
					ob.invalidated = true;
					ob.invalidatedTime = ts[i];
					invalidatedObs.push(ob);
					activeSwingObs.splice(k, 1);
				} else if (broken) {
					ob.mitigatedTime = ts[i];
					wickMitigatedObs.push(ob);
					if (wickMitigatedObs.length > 32) wickMitigatedObs.shift();
					activeSwingObs.splice(k, 1);
				}
			}
			for (let k = wickMitigatedObs.length - 1; k >= 0; k -= 1) {
				const ob = wickMitigatedObs[k];
				if (ob.direction === "bull" && c[i] < ob.bottom || ob.direction === "bear" && c[i] > ob.top) {
					ob.invalidated = true;
					ob.invalidatedTime = ts[i];
					invalidatedObs.push(ob);
					wickMitigatedObs.splice(k, 1);
				}
			}
			if (i >= 1) {
				const upperWick = h[i] - Math.max(c[i], o[i]);
				const lowerWick = Math.min(c[i], o[i]) - l[i];
				const bullishBar = !internalFilterConfluence || upperWick < lowerWick;
				const bearishBar = !internalFilterConfluence || upperWick > lowerWick;
				const highVisualDistinct = Number.isNaN(swing.high.level) || internal.high.level !== swing.high.level;
				const lowVisualDistinct = Number.isNaN(swing.low.level) || internal.low.level !== swing.low.level;
				checkStructure(i, "internal", internal, bullishBar, bearishBar, highVisualDistinct, lowVisualDistinct);
				checkStructure(i, "swing", swing, true, true, true, true);
			}
			barBiases[i] = internalBiasNum;
			if (i >= 1 && o[i - 1] !== 0) {
				const delta = (c[i - 1] - o[i - 1]) / (o[i - 1] * 100);
				cumDelta += Math.abs(delta);
			}
			for (let k = activeFvgs.length - 1; k >= 0; k -= 1) {
				const f = activeFvgs[k];
				if (f.direction === "bull") {
					if (!f.tapped && l[i] <= f.top) {
						f.tapped = true;
						events.push({
							barIndex: i,
							time: ts[i],
							event: "fvg_tap",
							direction: "bullish",
							top: f.top,
							bottom: f.bottom
						});
					}
					if (l[i] < f.bottom) {
						f.mitigatedIdx = i;
						f.mitigatedTime = ts[i];
						mitigatedFvgs.push(f);
						activeFvgs.splice(k, 1);
					}
				} else {
					if (!f.tapped && h[i] >= f.bottom) {
						f.tapped = true;
						events.push({
							barIndex: i,
							time: ts[i],
							event: "fvg_tap",
							direction: "bearish",
							top: f.top,
							bottom: f.bottom
						});
					}
					if (h[i] > f.top) {
						f.mitigatedIdx = i;
						f.mitigatedTime = ts[i];
						mitigatedFvgs.push(f);
						activeFvgs.splice(k, 1);
					}
				}
			}
			if (i >= 2 && o[i - 1] !== 0) {
				const threshold = fvgAuto ? cumDelta / i * 2 : 0;
				const delta = (c[i - 1] - o[i - 1]) / (o[i - 1] * 100);
				if (l[i] > h[i - 2] && c[i - 1] > h[i - 2] && delta > threshold) {
					activeFvgs.push({
						id: `fvg-bull-${ts[i]}`,
						direction: "bull",
						top: l[i],
						bottom: h[i - 2],
						formedIdx: i,
						startTime: ts[i - 1],
						tapped: false,
						mitigatedIdx: null,
						mitigatedTime: null
					});
					events.push({
						barIndex: i,
						time: ts[i],
						event: "fvg_formed",
						direction: "bullish",
						top: l[i],
						bottom: h[i - 2]
					});
				} else if (h[i] < l[i - 2] && c[i - 1] < l[i - 2] && -delta > threshold) {
					activeFvgs.push({
						id: `fvg-bear-${ts[i]}`,
						direction: "bear",
						top: l[i - 2],
						bottom: h[i],
						formedIdx: i,
						startTime: ts[i - 1],
						tapped: false,
						mitigatedIdx: null,
						mitigatedTime: null
					});
					events.push({
						barIndex: i,
						time: ts[i],
						event: "fvg_formed",
						direction: "bearish",
						top: l[i - 2],
						bottom: h[i]
					});
				}
			}
			td.update(i, h, l, ts);
			if (td.totalPivots !== tdSeenPivots) {
				tdSeenPivots = td.totalPivots;
				if (td.hist.length >= 6) {
					const k6 = td.hist.slice(-6);
					const px = k6.map((x) => x.price);
					const ix = k6.map((x) => x.barIndex);
					const last = k6[5];
					const drvRsi = [
						rsi[ix[1]],
						rsi[ix[3]],
						rsi[ix[5]]
					];
					const rsiReady = !Number.isNaN(drvRsi[0]) && !Number.isNaN(drvRsi[1]) && !Number.isNaN(drvRsi[2]);
					let dir;
					let ok;
					let hasDiv;
					if (last.kind === "low") {
						dir = "bull";
						ok = px[0] > px[2] && px[2] > px[4] && px[1] > px[3] && px[3] > px[5];
						hasDiv = rsiReady && drvRsi[0] < drvRsi[1] && drvRsi[1] < drvRsi[2];
					} else {
						dir = "bear";
						ok = px[0] < px[2] && px[2] < px[4] && px[1] < px[3] && px[3] < px[5];
						hasDiv = rsiReady && drvRsi[0] > drvRsi[1] && drvRsi[1] > drvRsi[2];
					}
					if (ok) {
						const drives = [
							px[1],
							px[3],
							px[5]
						];
						threeDrives.push({
							id: `3d-${dir}-${last.time}-${i}`,
							direction: dir,
							time: last.time,
							price: last.price,
							hasRsiDivergence: hasDiv,
							drives,
							rsiValues: rsiReady ? drvRsi : void 0
						});
						const eventDir = dir === "bull" ? "bullish" : "bearish";
						events.push({
							barIndex: i,
							time: ts[i],
							event: "three_drive",
							direction: eventDir,
							level: last.price
						});
						if (hasDiv) events.push({
							barIndex: i,
							time: ts[i],
							event: "three_drive_rsi",
							direction: eventDir,
							level: last.price
						});
					}
				}
			}
		}
		const cisd = detectCisdLevels(ts, o, h, l, c, atrMeasure, cmr, sweepCandidates);
		const CISD_SWEEP_MAX_BARS = 8;
		const CISD_NONSTRICT_SWEEP_MAX_BARS = 6;
		for (const item of cisd.items) {
			const ev = item.event;
			events.push(ev);
			let matchedSweep = false;
			for (let s = sweepCandidates.length - 1; s >= 0; s -= 1) {
				const cand = sweepCandidates[s];
				if (cand.consumed || cand.direction !== ev.direction) continue;
				const deltaBars = ev.barIndex - cand.barIndex;
				if (deltaBars < 0) continue;
				if (deltaBars > CISD_SWEEP_MAX_BARS) break;
				if (cand.strictLs) {
					matchedSweep = true;
					break;
				}
				if (deltaBars <= CISD_NONSTRICT_SWEEP_MAX_BARS && cand.barIndex >= item.deliveryStartIdx - 1) {
					if (ev.direction === "bullish" ? c[ev.barIndex] > cand.level : c[ev.barIndex] < cand.level) {
						let closesBeyond = 0;
						for (let k = cand.barIndex; k < ev.barIndex; k += 1) if (ev.direction === "bullish" ? c[k] < cand.level : c[k] > cand.level) closesBeyond += 1;
						if (closesBeyond <= 2) {
							matchedSweep = true;
							break;
						}
					}
				}
			}
			if (matchedSweep) {
				for (const cand of sweepCandidates) if (!cand.consumed && cand.direction === ev.direction && cand.barIndex <= ev.barIndex && ev.barIndex - cand.barIndex <= CISD_SWEEP_MAX_BARS) cand.consumed = true;
				events.push({
					barIndex: ev.barIndex,
					time: ev.time,
					event: "cisd_after_sweep",
					direction: ev.direction,
					level: ev.level
				});
			}
		}
		events.sort((a, b) => a.barIndex - b.barIndex);
		const oteZone = computeActiveOteZone(ts, h, l, swing, internal, oteLow, oteHigh);
		const toBias = (v) => v === 1 ? "Bullish" : v === -1 ? "Bearish" : "Neutral";
		const presentTime = ts[n - 1];
		const barSec = n >= 2 ? Math.max(1, ts[n - 1] - ts[n - 2]) : 900;
		const visibleInternalObs = activeInternalObs.slice(0, obCount).reverse().map((ob) => ({
			id: ob.id,
			tier: "internal",
			direction: ob.direction,
			top: ob.top,
			bottom: ob.bottom,
			startTime: ob.startTime,
			endTime: presentTime,
			mitigatedTime: null,
			origin: ob.origin,
			tapped: ob.tapped
		}));
		const visibleSwingObs = activeSwingObs.slice(0, swingObCount).reverse().map((ob) => ({
			id: ob.id,
			tier: "swing",
			direction: ob.direction,
			top: ob.top,
			bottom: ob.bottom,
			startTime: ob.startTime,
			endTime: presentTime,
			mitigatedTime: null,
			invalidated: false,
			invalidatedTime: null,
			origin: ob.origin,
			tapped: ob.tapped
		}));
		const maxInvalidated = mode === "present" ? Math.max(2, Math.min(4, obCount)) : Math.max(6, obCount * 2);
		const visibleInvalidatedObs = invalidatedObs.slice(-maxInvalidated).map((ob) => ({
			id: ob.id,
			tier: ob.tier,
			direction: ob.direction,
			top: ob.top,
			bottom: ob.bottom,
			startTime: ob.startTime,
			endTime: ob.invalidatedTime ?? presentTime,
			mitigatedTime: ob.mitigatedTime,
			invalidated: true,
			invalidatedTime: ob.invalidatedTime,
			origin: ob.origin,
			tapped: ob.tapped
		}));
		const visibleFvgs = [...mitigatedFvgs.slice(-8), ...activeFvgs.slice(-16)].sort((a, b) => a.formedIdx - b.formedIdx).map((f) => {
			const maxExtendEndTime = Math.min(presentTime + fvgExtend * barSec, f.startTime + Math.max(1, fvgExtend) * barSec);
			const endTime = f.mitigatedTime !== null ? Math.min(f.mitigatedTime, maxExtendEndTime) : maxExtendEndTime;
			return {
				id: f.id,
				direction: f.direction,
				top: f.top,
				bottom: f.bottom,
				startTime: f.startTime,
				endTime,
				mitigatedTime: f.mitigatedTime,
				tapped: f.tapped
			};
		});
		const swingBias = swingBiasNum !== 0 ? toBias(swingBiasNum) : toBias(internalBiasNum);
		const isBearishSwing = swingBias === "Bearish";
		const isBullishSwing = swingBias === "Bullish";
		const strongWeakLevels = [{
			id: `sw-top-${trailingTopTime}`,
			kind: isBearishSwing ? "strong_high" : "weak_high",
			label: isBearishSwing ? "Strong High" : "Weak High",
			strength: isBearishSwing ? "strong" : "weak",
			side: "high",
			price: trailingTop,
			startTime: trailingTopTime,
			endTime: presentTime
		}, {
			id: `sw-bot-${trailingBottomTime}`,
			kind: isBullishSwing ? "strong_low" : "weak_low",
			label: isBullishSwing ? "Strong Low" : "Weak Low",
			strength: isBullishSwing ? "strong" : "weak",
			side: "low",
			price: trailingBottom,
			startTime: trailingBottomTime,
			endTime: presentTime
		}];
		const premiumDiscountZones = Math.max(0, trailingTop - trailingBottom) > 0 ? {
			startTime: Math.min(trailingTopTime, trailingBottomTime),
			endTime: presentTime,
			trailingTop,
			trailingBottom,
			premiumTop: trailingTop,
			premiumBottom: .95 * trailingTop + .05 * trailingBottom,
			equilibriumTop: .525 * trailingTop + .475 * trailingBottom,
			equilibriumBottom: .525 * trailingBottom + .475 * trailingTop,
			discountTop: .95 * trailingBottom + .05 * trailingTop,
			discountBottom: trailingBottom
		} : null;
		const finalSwingBreaks = mode === "present" ? swingBreaks.slice(-1) : swingBreaks.slice(-16);
		const finalInternalBreaks = mode === "present" ? internalBreaks.slice(-1) : internalBreaks.slice(-20);
		const finalSwingLabels = mode === "present" ? swingLabels.slice(-1) : swingLabels.slice(-28);
		const finalEqualLevels = mode === "present" ? [...equalLevels.filter((e) => e.kind === "EQH").slice(-1), ...equalLevels.filter((e) => e.kind === "EQL").slice(-1)] : equalLevels.slice(-8);
		const finalLiquiditySweeps = mode === "present" ? liquiditySweeps.slice(-4) : liquiditySweeps.slice(-16);
		return {
			bias: swingBias,
			internalBias: toBias(internalBiasNum),
			structureBreaks: [...finalSwingBreaks, ...finalInternalBreaks],
			swingLabels: finalSwingLabels,
			strongWeakLevels,
			orderBlocks: visibleInternalObs,
			swingOrderBlocks: visibleSwingObs,
			invalidatedOrderBlocks: visibleInvalidatedObs,
			fvgs: visibleFvgs,
			equalLevels: finalEqualLevels,
			periodLevels,
			cisdLevels: cisd.levels,
			oteZone,
			premiumDiscountZones,
			liquiditySweeps: finalLiquiditySweeps,
			threeDrives: threeDrives.slice(-6),
			barBiases,
			events: events.slice(-120)
		};
	}
	// src/chart/smcWorker.ts
	const workerScope = self;
	workerScope.onmessage = (event) => {
		const { requestId, klines, periodLevels, options } = event.data;
		const result = computeSmcAnalysis(klines, periodLevels, options);
		workerScope.postMessage({
			requestId,
			result
		});
	};
})();
