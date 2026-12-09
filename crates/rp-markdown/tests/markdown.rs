use rp_domain::Heading;
use rp_markdown::{extract_headings, render_markdown};

#[test]
fn render_markdown_enables_gfm_tables_tasks_strikethrough_and_autolinks() {
    let markdown = concat!(
        "| Name | Value |\n",
        "| --- | --- |\n",
        "| A | B |\n\n",
        "- [x] done\n",
        "- [ ] pending\n\n",
        "~~deleted~~ and https://example.com\n",
    );

    let html = render_markdown(markdown);

    assert!(html.contains("<table>"));
    assert!(html.contains("<th>Name</th>"));
    assert!(html.contains("<td>B</td>"));
    assert!(html.contains("type=\"checkbox\""));
    assert!(html.contains("checked=\"\""));
    assert!(html.contains("<del>deleted</del>"));
    assert!(html.contains("<a href=\"https://example.com\">https://example.com</a>"));
}

#[test]
fn render_markdown_drops_raw_html_blocks_and_keeps_their_text() {
    let markdown =
        "# Title\n\n<span class=\"raw\">原样 HTML</span>\n\n<script>alert('x')</script>\n";

    let html = render_markdown(markdown);

    assert!(html.contains("<h1>Title</h1>"));
    assert!(html.contains("原样 HTML"));
    assert!(!html.contains("<script"));
    assert!(!html.contains("<span"));
    assert!(html.contains("<!-- raw HTML omitted -->"));
}

#[test]
fn render_markdown_blocks_remote_images_and_keeps_local_ones() {
    let html = render_markdown(
        "![remote](https://example.com/track.png)\n\n![local](images/diagram.png)\n",
    );

    assert!(html.contains("data-rypora-blocked-remote=\"true\""));
    assert!(!html.contains("https://example.com/track.png"));
    assert!(html.contains("src=\"images/diagram.png\""));
}

#[test]
fn render_markdown_neutralizes_unsafe_link_schemes() {
    let html = render_markdown("[bad](javascript:alert(1)) and [good](https://example.com)\n");

    assert!(!html.contains("javascript:"));
    assert!(html.contains("href=\"https://example.com\""));
}

#[test]
fn render_markdown_keeps_unknown_syntax_literal() {
    let markdown = ":unknown[value] and [[Wiki Link]] and ^^inserted^^\n";

    let html = render_markdown(markdown);

    assert!(html.contains(":unknown[value]"));
    assert!(html.contains("[[Wiki Link]]"));
    assert!(html.contains("^^inserted^^"));
    assert_eq!(
        markdown,
        ":unknown[value] and [[Wiki Link]] and ^^inserted^^\n"
    );
}

#[test]
fn extract_headings_covers_all_levels_with_source_lines_and_unique_slugs() {
    let markdown = concat!(
        "# 中文 标题\r\n",
        "## 中文 标题\r\n",
        "### Hello, World!\r\n",
        "#### 你好，世界！\r\n",
        "##### repeated\r\n",
        "###### repeated\r\n",
        "\r\n",
        "```md\r\n",
        "# not a heading\r\n",
        "```\r\n",
        "<h1>also not a heading</h1>\r\n",
    );

    assert_eq!(
        extract_headings(markdown),
        vec![
            Heading {
                level: 1,
                text: "中文 标题".into(),
                slug: "中文-标题".into(),
                line: 1,
            },
            Heading {
                level: 2,
                text: "中文 标题".into(),
                slug: "中文-标题-1".into(),
                line: 2,
            },
            Heading {
                level: 3,
                text: "Hello, World!".into(),
                slug: "hello-world".into(),
                line: 3,
            },
            Heading {
                level: 4,
                text: "你好，世界！".into(),
                slug: "你好世界".into(),
                line: 4,
            },
            Heading {
                level: 5,
                text: "repeated".into(),
                slug: "repeated".into(),
                line: 5,
            },
            Heading {
                level: 6,
                text: "repeated".into(),
                slug: "repeated-1".into(),
                line: 6,
            },
        ]
    );
}

#[test]
fn extract_headings_uses_inline_text_and_handles_setext_headings() {
    let markdown = "## **粗体** 和 `code` [链接](https://example.com)\n\nSetext\n---\n";

    assert_eq!(
        extract_headings(markdown),
        vec![
            Heading {
                level: 2,
                text: "粗体 和 code 链接".into(),
                slug: "粗体-和-code-链接".into(),
                line: 1,
            },
            Heading {
                level: 2,
                text: "Setext".into(),
                slug: "setext".into(),
                line: 3,
            },
        ]
    );
}

#[test]
fn extract_headings_avoids_collisions_with_naturally_suffixed_titles() {
    let headings = extract_headings("# Foo\n# Foo\n# Foo-1\n# Foo\n");

    assert_eq!(
        headings
            .iter()
            .map(|heading| heading.slug.as_str())
            .collect::<Vec<_>>(),
        vec!["foo", "foo-1", "foo-1-1", "foo-2"]
    );
}

#[test]
fn extract_headings_is_deterministic_for_empty_and_punctuation_only_titles() {
    let markdown = "# !!!\n# !!!\n# 中文_标题\n";

    let first = extract_headings(markdown);
    let second = extract_headings(markdown);

    assert_eq!(first, second);
    assert_eq!(first[0].slug, "heading");
    assert_eq!(first[1].slug, "heading-1");
    assert_eq!(first[2].slug, "中文_标题");
}

fn block_corpus(repeat: usize) -> String {
    let mut markdown = String::from("# 标题\n\n");
    for index in 0..repeat {
        markdown.push_str(&format!(
            "段落 {index}\n\n```rust\nfn main() {{}}\n```\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n> 引用 {index}\n\n- 项目\n\n![remote](https://example.com/x.png)\n\n"
        ));
    }
    markdown
}

#[test]
fn render_document_sections_reassemble_to_the_single_render_output() {
    let markdown = block_corpus(600);

    let document = rp_markdown::render_document(&markdown);
    let joined: String = document
        .sections
        .iter()
        .map(|section| section.html.as_str())
        .collect();

    assert!(document.sections.len() > 1, "expected multiple sections");
    assert_eq!(joined, render_markdown(&markdown));
    assert_eq!(document.html_bytes, joined.len());
}

#[test]
fn render_document_splits_only_on_top_level_block_boundaries() {
    let markdown = block_corpus(60);
    let html = render_markdown(&markdown);
    let sections = rp_markdown::split_html_sections(&html, 4_096);

    assert!(sections.len() > 2, "expected multiple sections");
    for (index, section) in sections.iter().enumerate() {
        if index + 1 == sections.len() {
            continue;
        }
        assert!(
            section.html.trim_end().ends_with('>'),
            "section {index} ends mid-block: {:?}",
            section.html
        );
        // Comrak emits a newline after each block, so a section opens right after it.
        assert!(
            section.html.trim_start().starts_with('<'),
            "section {index} does not start at a tag: {:?}",
            section.html
        );
    }
}

#[test]
fn render_document_keeps_every_heading_and_maps_them_to_sections() {
    let markdown = (0..50)
        .map(|index| format!("# H{index}\n\n"))
        .collect::<String>();
    let document = rp_markdown::render_document(&markdown);

    assert_eq!(document.headings.len(), 50);
    assert_eq!(document.headings[0].text, "H0");
    let mapped: usize = document
        .sections
        .iter()
        .map(|section| section.headings)
        .sum();
    assert_eq!(mapped, document.headings.len());
}

#[test]
fn render_document_keeps_duplicate_heading_slugs_unique_and_linear() {
    let markdown = (0..4_000)
        .map(|_| "## 小结\n\n正文\n\n")
        .collect::<String>();
    let started = std::time::Instant::now();
    let document = rp_markdown::render_document(&markdown);
    let elapsed = started.elapsed();

    assert_eq!(document.headings.len(), 4_000);
    let slugs: std::collections::HashSet<&str> = document
        .headings
        .iter()
        .map(|heading| heading.slug.as_str())
        .collect();
    assert_eq!(slugs.len(), 4_000, "every slug must stay unique");
    // Quadratic probing on repeated titles took ~600 ms for 38k headings.
    assert!(
        elapsed.as_millis() < 800,
        "duplicate-slug handling regressed: {elapsed:?}"
    );
}

#[test]
fn render_document_handles_a_large_generated_document() {
    let paragraph = "压力测试段落，包含**粗体**、`code` 与中文。\n\n";
    let mut markdown = String::from("# 大文档\n\n");
    while markdown.len() < 2_000_000 {
        markdown.push_str(paragraph);
    }

    let document = rp_markdown::render_document(&markdown);
    let joined: String = document
        .sections
        .iter()
        .map(|section| section.html.as_str())
        .collect();

    assert!(document.sections.len() > 4);
    assert!(!document.headings.is_empty());
    assert_eq!(joined, render_markdown(&markdown));
}

#[test]
fn sections_count_nested_headings_like_the_outline_does() {
    // A blockquoted heading is listed in `headings` (the AST walk descends into
    // blockquotes), so its section must count it too. When the two disagreed the
    // outline index drifted and clicks landed on the wrong block.
    let markdown = concat!(
        "# 标题\n\n",
        "> ## 引用小节\n\n",
        "> 引用正文\n\n",
        "> > ### 嵌套引用\n\n",
        "## 第二节\n\n正文\n",
    );

    let document = rp_markdown::render_document(markdown);
    let counted: usize = document
        .sections
        .iter()
        .map(|section| section.headings)
        .sum();

    assert_eq!(document.headings.len(), 4);
    assert_eq!(counted, document.headings.len());
}

#[test]
fn render_markdown_supports_math_footnotes_and_heading_anchors() {
    let markdown = concat!(
        "# 标题一\n\n",
        "行内公式 $E=mc^2$。\n\n",
        "$$\n\\int_0^1 x\\,dx\n$$\n\n",
        "脚注引用[^注]\n\n",
        "[^注]: 脚注内容\n\n",
        "[跳转到标题](#标题一)\n",
    );

    let html = render_markdown(markdown);

    assert!(
        html.contains("data-math-style=\"inline\""),
        "inline math missing: {html}"
    );
    assert!(
        html.contains("data-math-style=\"display\""),
        "display math missing: {html}"
    );
    assert!(html.contains("footnote"), "footnote markup missing: {html}");
    assert!(html.contains("脚注内容"), "footnote text missing: {html}");
    // comrak percent-encodes in-document targets; the reader decodes them back to slugs.
    assert!(
        html.contains("跳转到标题"),
        "in-document link text missing: {html}"
    );
    assert!(
        html.contains("href=\"#"),
        "in-document link target missing: {html}"
    );
}
