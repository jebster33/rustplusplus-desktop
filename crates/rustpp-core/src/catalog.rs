//! Static game data and the event catalog.
//!
//! The JSON files live in `src/shared/` and are compiled into both the UI and
//! this crate, so event kinds, colours, default alert rules, monument names
//! and item names can never drift apart between the two halves of the app.

use std::collections::HashMap;
use std::sync::OnceLock;

use serde::Deserialize;

use crate::types::{AlertRule, AlertRules};

const EVENTS_JSON: &str = include_str!("../../../src/shared/events.json");
const MONUMENTS_JSON: &str = include_str!("../../../src/shared/monuments.json");
const ITEMS_JSON: &str = include_str!("../../../src/shared/items.json");

/// Rust map grid cells are 146.28 world units wide.
pub const GRID_DIAMETER: f32 = 146.28;

#[derive(Debug, Clone, Deserialize)]
pub struct EventDef {
    pub kind: String,
    pub category: String,
    pub label: String,
    pub description: String,
    pub icon: String,
    pub color: String,
    pub defaults: AlertRule,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CategoryDef {
    pub id: String,
    pub label: String,
    pub description: String,
    pub icon: String,
}

#[derive(Debug, Deserialize)]
struct CatalogFile {
    categories: Vec<CategoryDef>,
    events: Vec<EventDef>,
}

struct Catalog {
    categories: Vec<CategoryDef>,
    events: Vec<EventDef>,
    by_kind: HashMap<String, usize>,
    monuments: HashMap<String, String>,
    items: HashMap<String, String>,
}

fn catalog() -> &'static Catalog {
    static CATALOG: OnceLock<Catalog> = OnceLock::new();
    CATALOG.get_or_init(|| {
        // These are compile-time constants checked by the tests below, so a
        // parse failure is a build defect, not a runtime condition.
        let file: CatalogFile = serde_json::from_str(EVENTS_JSON).expect("events.json is valid");
        let monuments = serde_json::from_str(MONUMENTS_JSON).expect("monuments.json is valid");
        let items = serde_json::from_str(ITEMS_JSON).expect("items.json is valid");
        let by_kind = file.events.iter().enumerate().map(|(i, e)| (e.kind.clone(), i)).collect();
        Catalog { categories: file.categories, events: file.events, by_kind, monuments, items }
    })
}

pub fn events() -> &'static [EventDef] {
    &catalog().events
}

pub fn categories() -> &'static [CategoryDef] {
    &catalog().categories
}

pub fn event(kind: &str) -> Option<&'static EventDef> {
    let c = catalog();
    c.by_kind.get(kind).map(|&i| &c.events[i])
}

pub fn default_alert_rules() -> AlertRules {
    events().iter().map(|e| (e.kind.clone(), e.defaults)).collect()
}

/// Display name for a Rust item id, falling back to `Item #id`.
pub fn item_name(id: i32) -> String {
    catalog().items.get(&id.to_string()).cloned().unwrap_or_else(|| format!("Item #{id}"))
}

/// Display name for a monument token, falling back to a tidied token.
pub fn monument_name(token: &str) -> String {
    if let Some(name) = catalog().monuments.get(token) {
        return name.clone();
    }
    token.strip_suffix("_display_name").unwrap_or(token).replace('_', " ")
}

/// Converts world coordinates to a Rust map grid reference such as `K12`.
/// Returns `None` outside the playable square (the ocean).
pub fn grid_from_coords(x: f32, y: f32, map_size: u32) -> Option<String> {
    let size = map_size as f32;
    if !(x.is_finite() && y.is_finite()) || x < 0.0 || y < 0.0 || x > size || y > size {
        return None;
    }
    let cells = (size / GRID_DIAMETER).floor() as i64;
    let col = ((x / GRID_DIAMETER).floor() as i64).min(cells);
    let row = (((size - y) / GRID_DIAMETER).floor() as i64).min(cells);
    let mut label = String::new();
    let mut n = col;
    loop {
        label.insert(0, (b'A' + (n % 26) as u8) as char);
        n = n / 26 - 1;
        if n < 0 {
            break;
        }
    }
    Some(format!("{label}{row}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_files_parse_and_are_consistent() {
        assert_eq!(events().len(), 16);
        let cats: Vec<&str> = categories().iter().map(|c| c.id.as_str()).collect();
        for e in events() {
            assert!(cats.contains(&e.category.as_str()), "{} has unknown category", e.kind);
            assert!(e.color.starts_with('#'));
        }
        assert!(event("alarm.triggered").is_some());
        // Rust+ stopped sending event markers, so these must stay gone
        assert!(event("cargo.spawn").is_none());
        assert!(event("vending.restock").is_none());
        assert!(event("nope").is_none());
    }

    #[test]
    fn names() {
        assert_eq!(monument_name("launchsite"), "Launch Site");
        assert_eq!(monument_name("some_new_display_name"), "some new");
        assert_eq!(item_name(-932201673), "Scrap");
        assert_eq!(item_name(1), "Item #1");
    }

    #[test]
    fn grid_references() {
        // a 4500 map has 30 cells; top-left corner is A0
        assert_eq!(grid_from_coords(10.0, 4490.0, 4500).as_deref(), Some("A0"));
        assert_eq!(grid_from_coords(4499.0, 1.0, 4500).as_deref(), Some("AE30"));
        assert_eq!(grid_from_coords(150.0, 4300.0, 4500).as_deref(), Some("B1"));
        assert_eq!(grid_from_coords(-1.0, 10.0, 4500), None);
        assert_eq!(grid_from_coords(f32::NAN, 10.0, 4500), None);
    }
}
