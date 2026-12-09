use std::io::Write;

fn main() {
    let path = std::env::args().nth(1).expect("need input path");
    let out = std::env::args().nth(2).expect("need output path");
    let src = std::fs::read_to_string(&path).expect("read");
    let document = rp_markdown::render_document(&src);
    let payload = serde_json::json!({
        "sections": document.sections,
        "headings": document.headings,
        "html_bytes": document.html_bytes,
    });
    let mut file = std::fs::File::create(&out).expect("create");
    file.write_all(payload.to_string().as_bytes())
        .expect("write");
    println!(
        "[dump] sections={} headings={} html_bytes={}",
        document.sections.len(),
        document.headings.len(),
        document.html_bytes
    );
}
