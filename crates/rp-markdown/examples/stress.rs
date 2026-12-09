fn main() {
    let path = std::env::args().nth(1).expect("need path");
    let src = std::fs::read_to_string(&path).expect("read");
    println!("[stress] bytes={} chars={}", src.len(), src.chars().count());

    let started = std::time::Instant::now();
    let document = rp_markdown::render_document(&src);
    println!(
        "[stress] render_document={:?} sections={} headings={} html={}MB",
        started.elapsed(),
        document.sections.len(),
        document.headings.len(),
        document.html_bytes / 1024 / 1024
    );

    let sizes: Vec<usize> = document.sections.iter().map(|s| s.html.len()).collect();
    println!(
        "[stress] section bytes min={} max={} total={}",
        sizes.iter().min().unwrap(),
        sizes.iter().max().unwrap(),
        sizes.iter().sum::<usize>()
    );
    let section_headings: usize = document.sections.iter().map(|s| s.headings).sum();
    println!(
        "[stress] section heading counts sum={} matches headings={}",
        section_headings,
        section_headings == document.headings.len()
    );

    let joined: String = document.sections.iter().map(|s| s.html.as_str()).collect();
    let single = rp_markdown::render_markdown(&src);
    println!("[stress] sections==single: {}", joined == single);
}
