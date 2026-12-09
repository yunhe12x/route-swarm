use route_core::*;
use std::time::Instant;

fn main() {
    let path = std::env::args().nth(1).unwrap_or("data/map_HFPD_1_3qc.json".into());
    let t = Instant::now();
    let g = load_map_json(&path, 0).unwrap();
    println!("loaded {} nodes / {} edges in {:?} (h_scale={:.3})",
        g.num_nodes(), g.edges.len(), t.elapsed(), g.h_scale);

    let mut s = Searcher::new(g.num_nodes());
    let a = g.id("1").unwrap();
    // 选同一连通区域内最远（代价最大）的可达点作为演示终点
    let best = (0..g.num_nodes() as u32)
        .filter_map(|b| s.search(&g, a, b, |_| false).map(|p| (b, p.cost)))
        .max_by(|x, y| x.1.total_cmp(&y.1));
    let b = best.unwrap().0;
    if let Some(p) = s.search(&g, a, b, |_| false) {
        let lbl: Vec<_> = p.nodes.iter().map(|&i| g.labels[i as usize].as_str()).collect();
        println!("{} -> {}: cost={:.3} hops={} expanded={}\n  {:?}",
            g.labels[a as usize], g.labels[b as usize], p.cost, p.edges.len(), p.expanded, lbl);
    }

    let n = g.num_nodes() as u32;
    let q = 100_000u32;
    let t = Instant::now();
    let mut found = 0;
    for k in 0..q {
        let (x, y) = ((k.wrapping_mul(2654435761)) % n, (k.wrapping_mul(40503) + 17) % n);
        found += s.search(&g, x, y, |_| false).is_some() as u32;
    }
    let el = t.elapsed();
    println!("{q} random queries: {:?} total, {:.2} us/query, {found} reachable",
        el, el.as_secs_f64() * 1e6 / q as f64);
}
