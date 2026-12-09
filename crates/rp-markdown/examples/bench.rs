fn main() {
    let paragraph = "Rypora 性能语料段落，包含中文、English、**bold**、`code` 与列表。\n\n- 项目一\n- 项目二\n\n";
    for &size in &[100_000usize, 300_000, 1_000_000] {
        let mut src = String::from("# 性能语料\n\n");
        while src.len() < size {
            src.push_str(paragraph);
        }
        let t = std::time::Instant::now();
        let html = rp_markdown::render_markdown(&src);
        let render = t.elapsed();
        let t = std::time::Instant::now();
        let h = rp_markdown::extract_headings(&src);
        let heads = t.elapsed();
        println!(
            "[rust] {}KB render={:?} headings={:?} ({}) html={}KB",
            size / 1000,
            render,
            heads,
            h.len(),
            html.len() / 1024
        );
    }
}
