//! Markdown rendering and heading extraction without source normalization.

use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use comrak::nodes::{AstNode, NodeValue};
use comrak::{parse_document, Arena, Options};
use regex::{Captures, Regex};
use rp_domain::{DocumentSection, Heading, RenderedDocument};

static IMAGE_TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?is)<img\b[^>]*>"#).unwrap());
static IMAGE_SRC: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?is)\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')"#).unwrap());
static LINK_TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?is)<a\b[^>]*>"#).unwrap());
static LINK_HREF: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?is)\shref\s*=\s*(?:"([^"]*)"|'([^']*)')"#).unwrap());

/// Default byte target for one virtualized section.
///
/// Balances two costs: fewer sections mean less JSON across the IPC boundary and
/// fewer objects for the frontend to hold, while smaller sections keep a single
/// mounted block cheap to lay out. 8 KB lands around 2,300 sections for a 19 MB
/// render, which transfers and rebuilds noticeably faster than 2 KB slices.
pub const DEFAULT_SECTION_TARGET: usize = 8_192;

/// Render CommonMark with GFM extensions. Raw HTML is dropped, remote images
/// are blocked, and unsafe link schemes are neutralized before returning HTML.
pub fn render_markdown(markdown: &str) -> String {
    let html = comrak::markdown_to_html(markdown, &options());
    block_remote_images(&html)
}

/// Render the whole document once: HTML sections for virtualization plus the
/// complete heading list.
///
/// The entire document is always rendered — nothing is capped or dropped by
/// size. Sections split on top-level block boundaries, so concatenating them
/// reproduces [`render_markdown`] byte for byte, and each section records how
/// many headings it owns so the outline can map an index to a section.
pub fn render_document(markdown: &str) -> RenderedDocument {
    let arena = Arena::new();
    let root = parse_document(&arena, markdown, &options());

    // `format_document` needs `io::Write`; buffer bytes then validate as UTF-8.
    let mut buffer: Vec<u8> = Vec::with_capacity(markdown.len().saturating_mul(2));
    let _ = comrak::html::format_document(root, &options(), &mut buffer);
    let html = String::from_utf8(buffer).unwrap_or_default();
    let html = block_remote_images(&html);

    let html_bytes = html.len();
    let sections = split_html_sections(&html, DEFAULT_SECTION_TARGET);
    let headings = collect_headings(root);

    RenderedDocument {
        sections,
        headings,
        html_bytes,
    }
}

fn is_heading_tag(name: &str) -> bool {
    matches!(name, "h1" | "h2" | "h3" | "h4" | "h5" | "h6")
}

fn is_void_tag(name: &str) -> bool {
    matches!(
        name,
        "br" | "hr"
            | "img"
            | "input"
            | "meta"
            | "link"
            | "wbr"
            | "source"
            | "track"
            | "area"
            | "col"
            | "embed"
            | "param"
    )
}

/// Split rendered HTML on top-level block boundaries into ~`target` byte sections.
///
/// Comrak escapes `<` and `>` inside text, so scanning for tag delimiters is
/// safe. Every returned slice starts and ends on a UTF-8 boundary because
/// delimiters and tag names are ASCII. Each section counts the `<h1>`–`<h6>`
/// elements it contains so the outline can locate a heading's section without
/// re-parsing the HTML.
pub fn split_html_sections(html: &str, target: usize) -> Vec<DocumentSection> {
    let bytes = html.as_bytes();
    let mut sections: Vec<DocumentSection> = Vec::new();
    let mut depth = 0usize;
    let mut section_start = 0usize;
    let mut headings = 0usize;
    let mut index = 0usize;

    macro_rules! cut {
        () => {
            sections.push(DocumentSection {
                html: html[section_start..index].to_owned(),
                headings,
            });
            section_start = index;
            headings = 0;
        };
    }

    while index < bytes.len() {
        if bytes[index] != b'<' {
            index += 1;
            continue;
        }

        if html[index..].starts_with("<!--") {
            let Some(offset) = html[index..].find("-->") else {
                break;
            };
            index += offset + 3;
            if depth == 0 && index - section_start >= target {
                cut!();
            }
            continue;
        }

        let Some(offset) = html[index..].find('>') else {
            break;
        };
        let tag_end = index + offset + 1;

        if bytes.get(index + 1) == Some(&b'/') {
            depth = depth.saturating_sub(1);
            index = tag_end;
            if depth == 0 && index - section_start >= target {
                cut!();
            }
            continue;
        }

        let name_start = index + 1;
        let mut name_end = name_start;
        while name_end + 1 < tag_end && bytes[name_end].is_ascii_alphanumeric() {
            name_end += 1;
        }
        let name = &html[name_start..name_end];
        let self_closing = bytes[tag_end - 2] == b'/';
        if !self_closing && !is_void_tag(name) {
            // Count headings at any depth, not just top-level ones: the outline
            // list comes from an AST walk that descends into blockquotes, lists
            // and footnotes, so a nested heading is in the list too. Counting
            // only top-level ones made the index drift by one per nested heading,
            // which sent outline clicks to the wrong block.
            if is_heading_tag(name) {
                headings += 1;
            }
            depth += 1;
        }
        index = tag_end;
        if depth == 0 && index - section_start >= target {
            cut!();
        }
    }

    if section_start < html.len() {
        sections.push(DocumentSection {
            html: html[section_start..].to_owned(),
            headings,
        });
    }
    if sections.is_empty() {
        sections.push(DocumentSection {
            html: String::new(),
            headings: 0,
        });
    }
    sections
}

fn block_remote_images(html: &str) -> String {
    let html = IMAGE_TAG.replace_all(html, |tag: &Captures| {
        IMAGE_SRC
            .replace_all(&tag[0], |source: &Captures| {
                let value = attr_value(source).trim();
                let blocked = value.starts_with("//")
                    || value.starts_with("http://")
                    || value.starts_with("https://")
                    || (value.contains(':')
                        && !value.starts_with("data:image/")
                        && !value.starts_with("blob:"));
                if blocked {
                    " data-rypora-blocked-remote=\"true\"".to_owned()
                } else {
                    source[0].to_owned()
                }
            })
            .into_owned()
    });
    LINK_TAG
        .replace_all(&html, |tag: &Captures| {
            LINK_HREF
                .replace_all(&tag[0], |source: &Captures| {
                    let value = attr_value(source).trim();
                    let scheme = value
                        .split_once(':')
                        .map(|(scheme, _)| scheme.to_ascii_lowercase());
                    if matches!(scheme.as_deref(), Some("javascript" | "vbscript" | "data")) {
                        " href=\"#\"".to_owned()
                    } else {
                        source[0].to_owned()
                    }
                })
                .into_owned()
        })
        .into_owned()
}

/// Read the attribute value from either the double- or single-quoted capture.
fn attr_value<'h>(captures: &Captures<'h>) -> &'h str {
    captures
        .get(1)
        .or_else(|| captures.get(2))
        .map(|value| value.as_str())
        .unwrap_or("")
}

/// Extract H1-H6 headings in document order with one-based source line numbers.
///
/// Slugs retain Unicode letters, lowercase them, turn whitespace into hyphens,
/// remove punctuation other than hyphens/underscores, and are made unique within
/// this document. Empty slugs use `heading`. Inline formatting is reduced to its
/// visible text; headings inside code blocks and raw HTML are not extracted.
pub fn extract_headings(markdown: &str) -> Vec<Heading> {
    let arena = Arena::new();
    let document = parse_document(&arena, markdown, &options());
    collect_headings(document)
}

/// Walk the AST once and collect every heading in document order.
///
/// Nothing is capped: the outline virtualizes its own list, so a document with
/// tens of thousands of headings still gets a complete, navigable index.
///
/// Blocks only descend into the containers that can hold another block
/// (blockquote, list, list item, footnote). Skipping paragraphs, code blocks,
/// tables and inline nodes is what keeps this linear in block count instead of
/// in total AST node count.
fn collect_headings<'a>(root: &'a AstNode<'a>) -> Vec<Heading> {
    let mut headings = Vec::new();
    let mut used_slugs = HashSet::new();
    let mut next_suffix: HashMap<String, u32> = HashMap::new();
    walk_block_headings(root, &mut headings, &mut used_slugs, &mut next_suffix);
    headings
}

/// Resolve a unique slug for `base`.
///
/// Naively probing `base-1`, `base-2`, … re-scans every collision, which turns
/// quadratic on documents with many repeated headings (a stress document can
/// have thousands of identically titled sections). `next_suffix` remembers where
/// the search left off so repeated titles stay O(1) amortized, while `used`
/// still guarantees global uniqueness against naturally suffixed titles.
fn unique_slug(
    base: String,
    next_suffix: &mut HashMap<String, u32>,
    used: &mut HashSet<String>,
) -> String {
    let start = next_suffix.get(&base).copied().unwrap_or(0);
    if start == 0 && used.insert(base.clone()) {
        next_suffix.insert(base.clone(), 1);
        return base;
    }
    let mut suffix = start.max(1);
    loop {
        let candidate = format!("{base}-{suffix}");
        suffix += 1;
        if used.insert(candidate.clone()) {
            next_suffix.insert(base, suffix);
            return candidate;
        }
    }
}

enum BlockWalk {
    Heading { level: u8, line: usize },
    Descend,
    Skip,
}

fn walk_block_headings<'a>(
    node: &'a AstNode<'a>,
    out: &mut Vec<Heading>,
    used_slugs: &mut HashSet<String>,
    next_suffix: &mut HashMap<String, u32>,
) {
    for child in node.children() {
        let action = {
            let data = child.data.borrow();
            match &data.value {
                NodeValue::Heading(heading) => BlockWalk::Heading {
                    level: heading.level,
                    line: data.sourcepos.start.line,
                },
                NodeValue::BlockQuote
                | NodeValue::List(_)
                | NodeValue::Item(_)
                | NodeValue::FootnoteDefinition(_) => BlockWalk::Descend,
                _ => BlockWalk::Skip,
            }
        };

        match action {
            BlockWalk::Heading { level, line } => {
                let text = heading_text(child);
                let slug = unique_slug(slugify(&text), next_suffix, used_slugs);
                out.push(Heading {
                    level,
                    text,
                    slug,
                    line,
                });
            }
            BlockWalk::Descend => walk_block_headings(child, out, used_slugs, next_suffix),
            BlockWalk::Skip => {}
        }
    }
}

/// Reduce a heading's inline content to visible text with collapsed whitespace.
///
/// Writes into one buffer instead of allocating a `String` per child node; a
/// stress document has tens of thousands of headings, so that matters.
fn heading_text<'a>(node: &'a AstNode<'a>) -> String {
    let mut raw = String::with_capacity(64);
    for child in node.children() {
        push_inline_text(child, &mut raw);
    }
    let mut text = String::with_capacity(raw.len());
    for word in raw.split_whitespace() {
        if !text.is_empty() {
            text.push(' ');
        }
        text.push_str(word);
    }
    text
}

fn push_inline_text<'a>(node: &'a AstNode<'a>, out: &mut String) {
    let ast = node.data.borrow();
    match &ast.value {
        NodeValue::Text(text) => out.push_str(text),
        NodeValue::Code(code) => out.push_str(&code.literal),
        NodeValue::SoftBreak | NodeValue::LineBreak => out.push(' '),
        NodeValue::HtmlInline(_) => {}
        _ => {
            for child in node.children() {
                push_inline_text(child, out);
            }
        }
    }
}

fn options() -> Options<'static> {
    let mut options = Options::default();
    options.extension.table = true;
    options.extension.tasklist = true;
    options.extension.strikethrough = true;
    options.extension.autolink = true;
    options.extension.footnotes = true;
    options.extension.math_dollars = true;
    options.extension.math_code = true;
    options.render.unsafe_ = false;
    options
}

fn slugify(text: &str) -> String {
    let mut slug = String::with_capacity(text.len());
    for character in text.chars() {
        if character.is_whitespace() || character == '-' {
            if !slug.is_empty() && !slug.ends_with('-') {
                slug.push('-');
            }
        } else if character.is_alphanumeric() || character == '_' {
            // CJK and other caseless scripts make up the bulk of headings here;
            // calling `to_lowercase()` builds an iterator per character for nothing.
            if character.is_ascii() {
                slug.push(character.to_ascii_lowercase());
            } else if character.is_uppercase() {
                slug.extend(character.to_lowercase());
            } else {
                slug.push(character);
            }
        }
    }

    // Trim hyphens without reallocating in the common case where there are none.
    let trimmed = slug.trim_matches('-');
    if trimmed.is_empty() {
        "heading".to_owned()
    } else if trimmed.len() == slug.len() {
        slug
    } else {
        trimmed.to_owned()
    }
}
