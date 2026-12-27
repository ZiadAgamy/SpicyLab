//! The built-in effect chain.
//!
//! Every channel runs the same chain in a fixed order, so what the rack shows
//! top to bottom is the order the signal meets it:
//!
//!   filter -> eq -> comp -> dist -> sat -> crush -> chorus -> delay
//!          -> reverb -> trem -> limiter
//!
//! Effects are off unless a project turns them on. Parameters arrive as a named
//! map from the project file and are read here into fixed slots; an unknown
//! name falls back to the default so an older project never fails to load.

use std::collections::BTreeMap;

use crate::project::FxSlot;

pub type Params = [f32; 6];

#[derive(Clone, Copy, Default)]
pub struct FxSet {
    pub filter: Option<Params>,
    pub eq: Option<Params>,
    pub comp: Option<Params>,
    pub dist: Option<Params>,
    pub sat: Option<Params>,
    pub crush: Option<Params>,
    pub chorus: Option<Params>,
    pub delay: Option<Params>,
    pub reverb: Option<Params>,
    pub trem: Option<Params>,
    pub limiter: Option<Params>,
}

impl FxSet {
    /// True when nothing is switched on, so a block can skip the chain.
    pub fn is_empty(&self) -> bool {
        self.filter.is_none()
            && self.eq.is_none()
            && self.comp.is_none()
            && self.dist.is_none()
            && self.sat.is_none()
            && self.crush.is_none()
            && self.chorus.is_none()
            && self.delay.is_none()
            && self.reverb.is_none()
            && self.trem.is_none()
            && self.limiter.is_none()
    }
}

fn read(params: &BTreeMap<String, f32>, name: &str, default: f32) -> f32 {
    params.get(name).copied().unwrap_or(default)
}

/// Where a named knob sits in its effect's numbers, and which effect it is.
/// Names match what the rack and the project file use, so an automation lane
/// can name a knob without knowing the order the effect stores it in.
pub fn with_knob(set: &FxSet, kind: &str, knob: &str, value: f32) -> Option<FxSet> {
    let index = match (kind, knob) {
        ("filter", "cutoff_hz") => 1,
        ("filter", "resonance") => 2,
        ("filter", "mix") => 3,
        ("eq", "low_db") => 0,
        ("eq", "low_hz") => 1,
        ("eq", "mid_db") => 2,
        ("eq", "mid_hz") => 3,
        ("eq", "high_db") => 4,
        ("eq", "high_hz") => 5,
        ("comp", "threshold_db") => 0,
        ("comp", "ratio") => 1,
        ("comp", "attack_ms") => 2,
        ("comp", "release_ms") => 3,
        ("comp", "makeup_db") => 4,
        ("dist", "drive") => 0,
        ("dist", "tone_hz") => 1,
        ("dist", "mix") => 2,
        ("dist", "output_db") => 3,
        ("sat", "drive") => 0,
        ("sat", "mix") => 1,
        ("sat", "output_db") => 2,
        ("crush", "bits") => 0,
        ("crush", "downsample") => 1,
        ("crush", "mix") => 2,
        ("chorus", "rate_hz") => 0,
        ("chorus", "depth") => 1,
        ("chorus", "mix") => 2,
        ("chorus", "delay_ms") => 3,
        ("delay", "time_ms") => 0,
        ("delay", "feedback") => 1,
        ("delay", "mix") => 2,
        ("delay", "tone_hz") => 3,
        ("reverb", "decay") => 0,
        ("reverb", "damp") => 1,
        ("reverb", "mix") => 2,
        ("reverb", "predelay_ms") => 3,
        ("trem", "rate_hz") => 0,
        ("trem", "depth") => 1,
        ("trem", "shape") => 2,
        ("limiter", "ceiling_db") => 0,
        ("limiter", "release_ms") => 1,
        _ => return None,
    };
    let mut out = *set;
    let slot = match kind {
        "filter" => out.filter.as_mut(),
        "eq" => out.eq.as_mut(),
        "comp" => out.comp.as_mut(),
        "dist" => out.dist.as_mut(),
        "sat" => out.sat.as_mut(),
        "crush" => out.crush.as_mut(),
        "chorus" => out.chorus.as_mut(),
        "delay" => out.delay.as_mut(),
        "reverb" => out.reverb.as_mut(),
        "trem" => out.trem.as_mut(),
        "limiter" => out.limiter.as_mut(),
        _ => return None,
    }?;
    if index < slot.len() {
        slot[index] = value;
    }
    Some(out)
}

/// Reduce the project's effect list to the slots the callback reads.
pub fn build_fx(slots: &[FxSlot]) -> FxSet {
    let mut set = FxSet::default();
    for slot in slots {
        if !slot.enabled {
            continue;
        }
        let p = &slot.params;
        match slot.kind.as_str() {
            "filter" => {
                set.filter = Some([
                    read(p, "type", 0.0),
                    read(p, "cutoff_hz", 12_000.0),
                    read(p, "resonance", 0.7),
                    read(p, "mix", 1.0),
                    0.0,
                    0.0,
                ])
            }
            "eq" => {
                set.eq = Some([
                    read(p, "low_db", 0.0),
                    read(p, "low_hz", 120.0),
                    read(p, "mid_db", 0.0),
                    read(p, "mid_hz", 1_000.0),
                    read(p, "high_db", 0.0),
                    read(p, "high_hz", 8_000.0),
                ])
            }
            "comp" => {
                set.comp = Some([
                    read(p, "threshold_db", -18.0),
                    read(p, "ratio", 3.0),
                    read(p, "attack_ms", 10.0),
                    read(p, "release_ms", 120.0),
                    read(p, "makeup_db", 0.0),
                    0.0,
                ])
            }
            "dist" => {
                set.dist = Some([
                    read(p, "drive", 6.0),
                    read(p, "tone_hz", 4_000.0),
                    read(p, "mix", 1.0),
                    read(p, "output_db", 0.0),
                    0.0,
                    0.0,
                ])
            }
            "sat" => {
                set.sat = Some([
                    read(p, "drive", 3.0),
                    read(p, "mix", 0.6),
                    read(p, "output_db", 0.0),
                    0.0,
                    0.0,
                    0.0,
                ])
            }
            "crush" => {
                set.crush = Some([
                    read(p, "bits", 8.0),
                    read(p, "downsample", 2.0),
                    read(p, "mix", 0.6),
                    0.0,
                    0.0,
                    0.0,
                ])
            }
            "chorus" => {
                set.chorus = Some([
                    read(p, "rate_hz", 0.8),
                    read(p, "depth", 0.4),
                    read(p, "mix", 0.4),
                    read(p, "delay_ms", 12.0),
                    0.0,
                    0.0,
                ])
            }
            "delay" => {
                set.delay = Some([
                    read(p, "time_ms", 250.0),
                    read(p, "feedback", 0.3),
                    read(p, "mix", 0.25),
                    read(p, "tone_hz", 6_000.0),
                    0.0,
                    0.0,
                ])
            }
            "reverb" => {
                set.reverb = Some([
                    read(p, "decay", 0.7),
                    read(p, "damp", 0.5),
                    read(p, "mix", 0.25),
                    read(p, "predelay_ms", 20.0),
                    0.0,
                    0.0,
                ])
            }
            "trem" => {
                set.trem = Some([
                    read(p, "rate_hz", 5.0),
                    read(p, "depth", 0.5),
                    read(p, "shape", 0.0),
                    0.0,
                    0.0,
                    0.0,
                ])
            }
            "limiter" => {
                set.limiter = Some([
                    read(p, "ceiling_db", -1.0),
                    read(p, "release_ms", 80.0),
                    0.0,
                    0.0,
                    0.0,
                    0.0,
                ])
            }
            _ => {}
        }
    }
    set
}

#[derive(Default)]
struct Biq {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    x1: f32,
    x2: f32,
    y1: f32,
    y2: f32,
}

impl Biq {
    fn set(&mut self, b0: f32, b1: f32, b2: f32, a0: f32, a1: f32, a2: f32) {
        if a0.abs() < 1e-9 {
            return;
        }
        self.b0 = b0 / a0;
        self.b1 = b1 / a0;
        self.b2 = b2 / a0;
        self.a1 = a1 / a0;
        self.a2 = a2 / a0;
    }

    fn lowpass(&mut self, hz: f32, q: f32, sr: f32) {
        let (sin_w, cos_w, alpha) = rbw(hz, q, sr);
        let _ = sin_w;
        self.set(
            (1.0 - cos_w) / 2.0,
            1.0 - cos_w,
            (1.0 - cos_w) / 2.0,
            1.0 + alpha,
            -2.0 * cos_w,
            1.0 - alpha,
        );
    }

    fn highpass(&mut self, hz: f32, q: f32, sr: f32) {
        let (_, cos_w, alpha) = rbw(hz, q, sr);
        self.set(
            (1.0 + cos_w) / 2.0,
            -(1.0 + cos_w),
            (1.0 + cos_w) / 2.0,
            1.0 + alpha,
            -2.0 * cos_w,
            1.0 - alpha,
        );
    }

    fn bandpass(&mut self, hz: f32, q: f32, sr: f32) {
        let (_, cos_w, alpha) = rbw(hz, q, sr);
        self.set(alpha, 0.0, -alpha, 1.0 + alpha, -2.0 * cos_w, 1.0 - alpha);
    }

    fn peaking(&mut self, hz: f32, gain_db: f32, q: f32, sr: f32) {
        let (_, cos_w, alpha) = rbw(hz, q, sr);
        let a = 10f32.powf(gain_db / 40.0);
        self.set(
            1.0 + alpha * a,
            -2.0 * cos_w,
            1.0 - alpha * a,
            1.0 + alpha / a,
            -2.0 * cos_w,
            1.0 - alpha / a,
        );
    }

    fn lowshelf(&mut self, hz: f32, gain_db: f32, sr: f32) {
        let w0 = std::f32::consts::TAU * hz.clamp(20.0, sr * 0.45) / sr;
        let (sin_w, cos_w) = w0.sin_cos();
        let a = 10f32.powf(gain_db / 40.0);
        let alpha = sin_w / 2.0 * std::f32::consts::SQRT_2;
        let two_sqrt_a_alpha = 2.0 * a.sqrt() * alpha;
        self.set(
            a * ((a + 1.0) - (a - 1.0) * cos_w + two_sqrt_a_alpha),
            2.0 * a * ((a - 1.0) - (a + 1.0) * cos_w),
            a * ((a + 1.0) - (a - 1.0) * cos_w - two_sqrt_a_alpha),
            (a + 1.0) + (a - 1.0) * cos_w + two_sqrt_a_alpha,
            -2.0 * ((a - 1.0) + (a + 1.0) * cos_w),
            (a + 1.0) + (a - 1.0) * cos_w - two_sqrt_a_alpha,
        );
    }

    fn highshelf(&mut self, hz: f32, gain_db: f32, sr: f32) {
        let w0 = std::f32::consts::TAU * hz.clamp(20.0, sr * 0.45) / sr;
        let (sin_w, cos_w) = w0.sin_cos();
        let a = 10f32.powf(gain_db / 40.0);
        let alpha = sin_w / 2.0 * std::f32::consts::SQRT_2;
        let two_sqrt_a_alpha = 2.0 * a.sqrt() * alpha;
        self.set(
            a * ((a + 1.0) + (a - 1.0) * cos_w + two_sqrt_a_alpha),
            -2.0 * a * ((a - 1.0) + (a + 1.0) * cos_w),
            a * ((a + 1.0) + (a - 1.0) * cos_w - two_sqrt_a_alpha),
            (a + 1.0) - (a - 1.0) * cos_w + two_sqrt_a_alpha,
            2.0 * ((a - 1.0) - (a + 1.0) * cos_w),
            (a + 1.0) - (a - 1.0) * cos_w - two_sqrt_a_alpha,
        );
    }

    fn run(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.b1 * self.x1 + self.b2 * self.x2
            - self.a1 * self.y1
            - self.a2 * self.y2;
        self.x2 = self.x1;
        self.x1 = x;
        self.y2 = self.y1;
        self.y1 = y;
        y
    }
}

fn rbw(hz: f32, q: f32, sr: f32) -> (f32, f32, f32) {
    let w0 = std::f32::consts::TAU * hz.clamp(20.0, sr * 0.45) / sr;
    let (sin_w, cos_w) = w0.sin_cos();
    let alpha = sin_w / (2.0 * q.clamp(0.2, 12.0));
    (sin_w, cos_w, alpha)
}

/// A small Schroeder reverb: four damped combs into two allpasses.
struct Reverb {
    combs: [Vec<f32>; 4],
    comb_pos: [usize; 4],
    damp: [f32; 4],
    aps: [Vec<f32>; 2],
    ap_pos: [usize; 2],
    pre: Vec<f32>,
    pre_pos: usize,
}

impl Reverb {
    fn new(sr: f32) -> Self {
        let comb_ms = [29.7, 37.1, 41.1, 43.7];
        let ap_ms = [5.0, 1.7];
        Self {
            combs: std::array::from_fn(|i| vec![0.0; (comb_ms[i] * sr / 1000.0) as usize + 1]),
            comb_pos: [0; 4],
            damp: [0.0; 4],
            aps: std::array::from_fn(|i| vec![0.0; (ap_ms[i] * sr / 1000.0) as usize + 1]),
            ap_pos: [0; 2],
            pre: vec![0.0; (sr * 0.2) as usize + 1],
            pre_pos: 0,
        }
    }

    fn run(&mut self, x: f32, decay: f32, damp: f32, predelay_ms: f32) -> f32 {
        let pre_len = ((predelay_ms.max(0.0) / 1000.0) * self.pre.len() as f32 * 5.0) as usize;
        let pre_len = pre_len.min(self.pre.len() - 1);
        let wet_in = if pre_len > 0 {
            let read = (self.pre_pos + self.pre.len() - pre_len) % self.pre.len();
            let delayed = self.pre[read];
            self.pre[self.pre_pos] = x;
            self.pre_pos = (self.pre_pos + 1) % self.pre.len();
            delayed
        } else {
            x
        };
        let decay = decay.clamp(0.0, 0.97);
        let damp = damp.clamp(0.0, 0.95);
        let mut sum = 0.0;
        for index in 0..4 {
            let len = self.combs[index].len();
            let out = self.combs[index][self.comb_pos[index]];
            self.damp[index] = out * (1.0 - damp) + self.damp[index] * damp;
            self.combs[index][self.comb_pos[index]] = wet_in + self.damp[index] * decay;
            self.comb_pos[index] = (self.comb_pos[index] + 1) % len;
            sum += out;
        }
        let mut value = sum * 0.25;
        for index in 0..2 {
            let len = self.aps[index].len();
            let buffered = self.aps[index][self.ap_pos[index]];
            let out = -value + buffered;
            self.aps[index][self.ap_pos[index]] = value + buffered * 0.5;
            self.ap_pos[index] = (self.ap_pos[index] + 1) % len;
            value = out;
        }
        value
    }
}

/// One channel's effect state. Everything here is per channel and per voice of
/// the chain, so two tracks never share a delay line or a compressor envelope.
pub struct FxChain {
    sr: f32,
    filter: Biq,
    filter_key: Params,
    eq_low: Biq,
    eq_mid: Biq,
    eq_high: Biq,
    eq_key: [f32; 6],
    comp_env: f32,
    dist_tone: Biq,
    dist_key: f32,
    crush_hold: f32,
    crush_count: u32,
    chorus: Vec<f32>,
    chorus_pos: usize,
    chorus_phase: f32,
    delay: Vec<f32>,
    delay_pos: usize,
    delay_tone: f32,
    reverb: Reverb,
    trem_phase: f32,
    lim_env: f32,
}

impl FxChain {
    pub fn new(sr: f32) -> Self {
        Self {
            sr,
            filter: Biq::default(),
            filter_key: [f32::NAN; 6],
            eq_low: Biq::default(),
            eq_mid: Biq::default(),
            eq_high: Biq::default(),
            eq_key: [f32::NAN; 6],
            comp_env: 0.0,
            dist_tone: Biq::default(),
            dist_key: f32::NAN,
            crush_hold: 0.0,
            crush_count: 0,
            chorus: vec![0.0; (sr * 0.05) as usize + 1],
            chorus_pos: 0,
            chorus_phase: 0.0,
            delay: vec![0.0; (sr * 2.0) as usize + 1],
            delay_pos: 0,
            delay_tone: 0.0,
            reverb: Reverb::new(sr),
            trem_phase: 0.0,
            lim_env: 0.0,
        }
    }

    pub fn process(&mut self, input: f32, set: &FxSet) -> f32 {
        let mut x = input;
        let sr = self.sr;

        if let Some(p) = set.filter {
            if p != self.filter_key {
                self.filter_key = p;
                let q = p[2].clamp(0.2, 8.0);
                match p[0] as i32 {
                    1 => self.filter.highpass(p[1], q, sr),
                    2 => self.filter.bandpass(p[1], q, sr),
                    _ => self.filter.lowpass(p[1], q, sr),
                }
            }
            let wet = self.filter.run(x);
            x = x + (wet - x) * p[3].clamp(0.0, 1.0);
        }

        if let Some(p) = set.eq {
            if p != self.eq_key {
                self.eq_key = p;
                self.eq_low.lowshelf(p[1], p[0], sr);
                self.eq_mid.peaking(p[3], p[2], 1.0, sr);
                self.eq_high.highshelf(p[5], p[4], sr);
            }
            x = self.eq_low.run(x);
            x = self.eq_mid.run(x);
            x = self.eq_high.run(x);
        }

        if let Some(p) = set.comp {
            let threshold = db_to_gain(p[0]);
            let ratio = p[1].clamp(1.0, 20.0);
            let attack = (-1.0 / (p[2].max(0.1) * 0.001 * sr)).exp();
            let release = (-1.0 / (p[3].max(1.0) * 0.001 * sr)).exp();
            let level = x.abs();
            let coeff = if level > self.comp_env { attack } else { release };
            self.comp_env = level + (self.comp_env - level) * coeff;
            let over = self.comp_env / threshold.max(1e-6);
            let gain = if over > 1.0 {
                1.0 / over.powf(1.0 - 1.0 / ratio)
            } else {
                1.0
            };
            x = x * gain * db_to_gain(p[4]);
        }

        if let Some(p) = set.dist {
            let drive = 1.0 + p[0].clamp(0.0, 40.0);
            let shaped = (x * drive).tanh();
            if p[1] != self.dist_key {
                self.dist_key = p[1];
                self.dist_tone.lowpass(p[1], 0.7, sr);
            }
            let toned = self.dist_tone.run(shaped);
            let wet = toned * db_to_gain(p[3]);
            x = x + (wet - x) * p[2].clamp(0.0, 1.0);
        }

        if let Some(p) = set.sat {
            let drive = 1.0 + p[0].clamp(0.0, 30.0);
            let wet = (x * drive).tanh() / drive.tanh().max(1e-6) * db_to_gain(p[2]);
            x = x + (wet - x) * p[1].clamp(0.0, 1.0);
        }

        if let Some(p) = set.crush {
            let bits = p[0].clamp(2.0, 16.0);
            let step = (2.0f32.powf(bits - 1.0)).max(1.0);
            let hold = p[1].clamp(1.0, 32.0) as u32;
            self.crush_count += 1;
            if self.crush_count >= hold {
                self.crush_count = 0;
                self.crush_hold = (x * step).round() / step;
            }
            x = x + (self.crush_hold - x) * p[2].clamp(0.0, 1.0);
        }

        if let Some(p) = set.chorus {
            let len = self.chorus.len();
            let base = (p[3].clamp(1.0, 40.0) / 1000.0) * sr;
            let depth = (p[1].clamp(0.0, 1.0) * 0.008) * sr;
            let lfo = (self.chorus_phase * std::f32::consts::TAU).sin();
            self.chorus_phase += p[0].clamp(0.05, 8.0) / sr;
            if self.chorus_phase >= 1.0 {
                self.chorus_phase -= 1.0;
            }
            let offset = (base + depth * (1.0 + lfo)).clamp(1.0, len as f32 - 2.0);
            let read = (self.chorus_pos + len - offset as usize) % len;
            let wet = self.chorus[read];
            self.chorus[self.chorus_pos] = x;
            self.chorus_pos = (self.chorus_pos + 1) % len;
            x = x + wet * p[2].clamp(0.0, 1.0);
        }

        if let Some(p) = set.delay {
            let len = self.delay.len();
            let samples = ((p[0].clamp(1.0, 1900.0) / 1000.0) * sr) as usize;
            let read = (self.delay_pos + len - samples.min(len - 1)) % len;
            let echo = self.delay[read];
            self.delay_tone += (echo - self.delay_tone) * 0.35f32.min(1.0);
            let tone_hz = p[3].clamp(200.0, 18_000.0);
            let alpha = (1.0 - (-std::f32::consts::TAU * tone_hz / sr).exp()).clamp(0.0, 1.0);
            self.delay_tone += (echo - self.delay_tone) * alpha;
            self.delay[self.delay_pos] = x + self.delay_tone * p[1].clamp(0.0, 0.95);
            self.delay_pos = (self.delay_pos + 1) % len;
            x = x * (1.0 - p[2].clamp(0.0, 1.0)) + echo * p[2].clamp(0.0, 1.0);
        }

        if let Some(p) = set.reverb {
            let wet = self.reverb.run(x, p[0], p[1], p[3]);
            x = x + wet * p[2].clamp(0.0, 1.0);
        }

        if let Some(p) = set.trem {
            let lfo = if p[2] >= 0.5 {
                let phase = self.trem_phase * 4.0;
                if phase < 1.0 {
                    phase
                } else if phase < 3.0 {
                    2.0 - phase
                } else {
                    phase - 4.0
                }
            } else {
                (self.trem_phase * std::f32::consts::TAU).sin() * 0.5 + 0.5
            };
            self.trem_phase += p[0].clamp(0.05, 20.0) / sr;
            if self.trem_phase >= 1.0 {
                self.trem_phase -= 1.0;
            }
            let depth = p[1].clamp(0.0, 1.0);
            x *= 1.0 - depth * (1.0 - lfo.clamp(0.0, 1.0));
        }

        if let Some(p) = set.limiter {
            let ceiling = db_to_gain(p[0].min(0.0));
            let release = (-1.0 / (p[1].max(5.0) * 0.001 * sr)).exp();
            let level = x.abs();
            if level > self.lim_env {
                self.lim_env = level;
            } else {
                self.lim_env = level + (self.lim_env - level) * release;
            }
            if self.lim_env > ceiling {
                x *= ceiling / self.lim_env.max(1e-6);
            }
        }

        x
    }
}

/// Run the master chain over a whole block, one chain per side.
pub fn apply_master(
    set: &FxSet,
    chains: &mut (FxChain, FxChain),
    left: &mut [f32],
    right: &mut [f32],
) {
    if set.is_empty() {
        return;
    }
    for index in 0..left.len() {
        left[index] = chains.0.process(left[index], set);
        right[index] = chains.1.process(right[index], set);
    }
}

fn db_to_gain(db: f32) -> f32 {
    10f32.powf(db / 20.0)
}
