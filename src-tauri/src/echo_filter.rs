use std::collections::VecDeque;

const MAX_SENT_HISTORY: usize = 64;
const CHANNEL_TOLERANCE: u8 = 3;

#[derive(Clone, Copy, Debug)]
pub struct Reading {
    pub color_index: u8,
    pub h: f64,
    pub s: f64,
    pub l: f64,
}

// HLS in 0..=1 to 8-bit RGB.
fn to_rgb(reading: &Reading) -> [u8; 3] {
    let Reading { h, s, l, .. } = *reading;
    let chroma = (1.0 - (2.0 * l - 1.0).abs()) * s;
    let sector = (h.rem_euclid(1.0)) * 6.0;
    let x = chroma * (1.0 - (sector % 2.0 - 1.0).abs());
    let (r, g, b) = match sector as u32 {
        0 => (chroma, x, 0.0),
        1 => (x, chroma, 0.0),
        2 => (0.0, chroma, x),
        3 => (0.0, x, chroma),
        4 => (x, 0.0, chroma),
        _ => (chroma, 0.0, x),
    };
    let offset = l - chroma / 2.0;
    let quantize = |v: f64| ((v + offset).clamp(0.0, 1.0) * 255.0).round() as u8;
    [quantize(r), quantize(g), quantize(b)]
}

fn same_color(a: &Reading, b: &Reading) -> bool {
    a.color_index == b.color_index
        && to_rgb(a)
            .iter()
            .zip(to_rgb(b).iter())
            .all(|(x, y)| x.abs_diff(*y) <= CHANNEL_TOLERANCE)
}

/// Distinguishes colors that changed inside CSP from replies reflecting our own writes.
/// CSP answers in order over TCP, so a reply either equals the last accepted state (stale)
/// or one of the colors we sent (echo); anything else was changed by the user inside CSP.
#[derive(Default)]
pub struct EchoFilter {
    snapshot: Option<Reading>,
    sent: VecDeque<Reading>,
}

impl EchoFilter {
    pub fn record_sent(&mut self, reading: Reading) {
        if self.sent.len() == MAX_SENT_HISTORY {
            self.sent.pop_front();
        }
        self.sent.push_back(reading);
    }

    pub fn is_external_change(&mut self, reading: Reading) -> bool {
        if let Some(echo_position) = self.sent.iter().rposition(|sent| same_color(sent, &reading)) {
            self.sent.drain(..=echo_position);
            self.snapshot = Some(reading);
            return false;
        }
        if self.snapshot.as_ref().is_some_and(|snapshot| same_color(snapshot, &reading)) {
            return false;
        }
        self.sent.clear();
        self.snapshot = Some(reading);
        true
    }

    pub fn reset(&mut self) {
        *self = Self::default();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reading(h: f64, s: f64, l: f64) -> Reading {
        Reading { color_index: 0, h, s, l }
    }

    #[test]
    fn first_reading_is_external() {
        let mut filter = EchoFilter::default();
        assert!(filter.is_external_change(reading(0.1, 0.5, 0.5)));
    }

    #[test]
    fn repeated_reading_is_ignored() {
        let mut filter = EchoFilter::default();
        filter.is_external_change(reading(0.1, 0.5, 0.5));
        assert!(!filter.is_external_change(reading(0.1, 0.5, 0.5)));
    }

    #[test]
    fn stale_reply_after_send_is_ignored() {
        let mut filter = EchoFilter::default();
        filter.is_external_change(reading(0.1, 0.5, 0.5));
        filter.record_sent(reading(0.6, 0.5, 0.5));
        assert!(!filter.is_external_change(reading(0.1, 0.5, 0.5)));
        assert!(!filter.is_external_change(reading(0.6, 0.5, 0.5)));
    }

    #[test]
    fn stale_reply_between_drag_steps_is_ignored() {
        let mut filter = EchoFilter::default();
        filter.is_external_change(reading(0.1, 0.5, 0.5));
        filter.record_sent(reading(0.2, 0.5, 0.5));
        filter.record_sent(reading(0.3, 0.5, 0.5));
        filter.record_sent(reading(0.4, 0.5, 0.5));
        assert!(!filter.is_external_change(reading(0.2, 0.5, 0.5)));
        filter.record_sent(reading(0.5, 0.5, 0.5));
        assert!(!filter.is_external_change(reading(0.4, 0.5, 0.5)));
        assert!(!filter.is_external_change(reading(0.5, 0.5, 0.5)));
    }

    #[test]
    fn quantized_echo_is_ignored() {
        let mut filter = EchoFilter::default();
        filter.is_external_change(reading(0.1, 0.5, 0.5));
        filter.record_sent(reading(0.6, 0.5, 0.5));
        assert!(!filter.is_external_change(reading(0.6004, 0.5004, 0.5004)));
    }

    #[test]
    fn change_made_in_csp_is_external() {
        let mut filter = EchoFilter::default();
        filter.is_external_change(reading(0.1, 0.5, 0.5));
        filter.record_sent(reading(0.6, 0.5, 0.5));
        filter.is_external_change(reading(0.6, 0.5, 0.5));
        assert!(filter.is_external_change(reading(0.9, 0.8, 0.3)));
    }

    #[test]
    fn returning_to_old_color_in_csp_is_external() {
        let mut filter = EchoFilter::default();
        filter.is_external_change(reading(0.1, 0.5, 0.5));
        filter.record_sent(reading(0.6, 0.5, 0.5));
        filter.is_external_change(reading(0.6, 0.5, 0.5));
        assert!(filter.is_external_change(reading(0.1, 0.5, 0.5)));
    }

    #[test]
    fn switching_color_index_is_external() {
        let mut filter = EchoFilter::default();
        filter.is_external_change(reading(0.1, 0.5, 0.5));
        let sub = Reading { color_index: 1, ..reading(0.1, 0.5, 0.5) };
        assert!(filter.is_external_change(sub));
    }

    #[test]
    fn rgb_conversion_matches_known_colors() {
        assert_eq!(to_rgb(&reading(0.0, 1.0, 0.5)), [255, 0, 0]);
        assert_eq!(to_rgb(&reading(1.0 / 3.0, 1.0, 0.5)), [0, 255, 0]);
        assert_eq!(to_rgb(&reading(0.0, 0.0, 1.0)), [255, 255, 255]);
    }
}
