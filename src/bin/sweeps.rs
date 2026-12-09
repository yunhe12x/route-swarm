//! 参数扫描实验：同一问题、同一实例上，不同方法的结果与理论值 / 最优值 / 下界的差距随参数怎么变。
#![allow(non_snake_case)]
//! 输出 web/data/{single2,moo,mapf2,assign2,rl2}.json
//! 运行：cargo run --release --bin sweeps [-- map.json out_dir]

use route_core::algo::{more, moo, pareto, single, theory, util};
use route_core::mapf::{cbs::cbs, ecbs::ecbs, pibt, pp::prioritized, st_astar::Params, Instance};
use route_core::opt::{assign::{greedy, hungarian}, more as om, sa};
use route_core::rl::more as rm;
use route_core::rng::Rng;
use route_core::*;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

fn write(dir: &str, name: &str, v: &Value) {
    let p = format!("{dir}/{name}.json");
    std::fs::write(&p, serde_json::to_string(v).unwrap()).unwrap();
    println!("  → {p}");
}
fn mean(v: &[f64]) -> f64 {
    let f: Vec<f64> = v.iter().copied().filter(|x| x.is_finite()).collect();
    if f.is_empty() { f64::NAN } else { f.iter().sum::<f64>() / f.len() as f64 }
}
fn pct(v: &[f64], q: f64) -> f64 {
    let mut f: Vec<f64> = v.iter().copied().filter(|x| x.is_finite()).collect();
    if f.is_empty() { return f64::NAN; }
    f.sort_by(|a, b| a.total_cmp(b));
    f[((f.len() - 1) as f64 * q).round() as usize]
}
fn r4(x: f64) -> Value {
    if x.is_finite() { json!((x * 1e4).round() / 1e4) } else { Value::Null }
}
fn us<T>(f: impl FnOnce() -> T) -> (T, f64) {
    let t0 = Instant::now();
    let r = f();
    (r, t0.elapsed().as_secs_f64() * 1e6)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let map = args.get(1).map(String::as_str).unwrap_or("data/map_HFPD_1_3qc.json");
    let out = args.get(2).map(String::as_str).unwrap_or("web/data");
    let only: Option<&str> = args.get(3).map(String::as_str);
    let run = |k: &str| only.map_or(true, |o| o.split(',').any(|x| x == k));
    let g = load_map_json(map, 0).unwrap();
    let (_, comps) = util::scc(&g);
    let big = comps[0].clone();
    let n = g.num_nodes();

    /* ============ 单车最短路 ============ */
    if run("single") {
        println!("S1 single-agent sweeps");
        let mut rng = Rng::new(101);
        let qs: Vec<(u32, u32, f64, u32)> = (0..1000).map(|_| {
            let p = rng.sample(&big, 2);
            let d = single::best_first(&g, p[0], p[1], 0.0, false).cost;
            let hops = util::bfs_hops_to(&g, p[1])[p[0] as usize];
            (p[0], p[1], d, hops)
        }).collect();
        // w 扫描（含 GBFS = w→∞）
        let ws = [1.0, 1.1, 1.25, 1.5, 2.0, 3.0, 5.0, 10.0];
        let mut wrows = Vec::new();
        for &w in &ws {
            let (mut r, mut e, mut t) = (Vec::new(), Vec::new(), Vec::new());
            for &(s, tt, d, _) in &qs {
                let tr = single::best_first(&g, s, tt, w, false);
                r.push(tr.cost / d); e.push(tr.expanded as f64); t.push(tr.micros);
            }
            wrows.push(json!({"w": w, "bound": w, "ratio_mean": r4(mean(&r)), "ratio_p95": r4(pct(&r, 0.95)), "ratio_max": r4(pct(&r, 1.0)),
                "optimal_pct": r4(r.iter().filter(|&&x| x < 1.0 + 1e-9).count() as f64 / r.len() as f64 * 100.0), "expanded": r4(mean(&e)), "us": r4(mean(&t))}));
        }
        let (mut r, mut e) = (Vec::new(), Vec::new());
        for &(s, tt, d, _) in &qs { let tr = more::gbfs(&g, s, tt); r.push(tr.cost / d); e.push(tr.expanded as f64); }
        let gbfs = json!({"ratio_mean": r4(mean(&r)), "ratio_p95": r4(pct(&r, 0.95)), "ratio_max": r4(pct(&r, 1.0)), "expanded": r4(mean(&e)),
            "optimal_pct": r4(r.iter().filter(|&&x| x < 1.0 + 1e-9).count() as f64 / r.len() as f64 * 100.0)});
        // 束宽
        let mut brows = Vec::new();
        for &k in &[1usize, 2, 4, 8, 16, 32, 64, 128] {
            let (mut r, mut e, mut ok) = (Vec::new(), Vec::new(), 0);
            for &(s, tt, d, _) in &qs {
                let tr = more::beam(&g, s, tt, k);
                e.push(tr.expanded as f64);
                if tr.path.is_some() { ok += 1; r.push(tr.cost / d); }
            }
            brows.push(json!({"k": k, "success": r4(ok as f64 / qs.len() as f64 * 100.0), "ratio_mean": r4(mean(&r)), "ratio_max": r4(pct(&r, 1.0)), "expanded": r4(mean(&e))}));
        }
        // 预处理型方法
        let (alts, alt_prep): (Vec<(usize, more::Alt)>, Vec<f64>) = [1usize, 2, 4, 8, 16].iter().map(|&k| { let (a, t) = us(|| more::Alt::new(&g, &big, k)); ((k, a), t / 1e3) }).unzip();
        let (ch, _) = us(|| more::Ch::new(&g));
        // 按距离分组的扩展量
        let bins = [(0u32, 10u32), (10, 20), (20, 30), (30, 45), (45, 1000)];
        let names = ["Dijkstra", "A*", "双向 Dijkstra", "ALT (8 地标)", "CH", "GBFS"];
        let mut by: Vec<Vec<(Vec<f64>, Vec<f64>)>> = vec![vec![(vec![], vec![]); bins.len()]; names.len()];
        let alt8 = &alts[3].1;
        for &(s, tt, _, hops) in &qs {
            let Some(b) = bins.iter().position(|&(lo, hi)| hops >= lo && hops < hi) else { continue };
            let res: [(f64, f64); 6] = [
                { let t = single::best_first(&g, s, tt, 0.0, false); (t.expanded as f64, t.micros) },
                { let t = single::best_first(&g, s, tt, 1.0, false); (t.expanded as f64, t.micros) },
                { let t = more::bidir_dijkstra(&g, s, tt); (t.expanded as f64, t.micros) },
                { let t = more::astar_with(&g, s, tt, |v| alt8.h(v, tt)); (t.expanded as f64, t.micros) },
                { let ((_, st), u) = us(|| ch.query(s, tt)); (st as f64, u) },
                { let t = more::gbfs(&g, s, tt); (t.expanded as f64, t.micros) },
            ];
            for (k, &(e, u)) in res.iter().enumerate() { by[k][b].0.push(e); by[k][b].1.push(u); }
        }
        let dist_rows: Vec<Value> = names.iter().enumerate().map(|(k, nm)| json!({"name": nm,
            "expanded": by[k].iter().map(|x| r4(mean(&x.0))).collect::<Vec<_>>(), "us": by[k].iter().map(|x| r4(mean(&x.1))).collect::<Vec<_>>()})).collect();
        let alt_rows: Vec<Value> = alts.iter().zip(&alt_prep).map(|((k, a), &pm)| {
            let (mut e, mut t) = (Vec::new(), Vec::new());
            for &(s, tt, _, _) in &qs { let tr = more::astar_with(&g, s, tt, |v| a.h(v, tt)); e.push(tr.expanded as f64); t.push(tr.micros); }
            json!({"k": k, "expanded": r4(mean(&e)), "us": r4(mean(&t)), "prep_ms": r4(pm), "mem_floats": 2 * k * n})
        }).collect();
        // IDA*
        let mut ida = Vec::new();
        let mut rq = Rng::new(7);
        for &(lo, hi) in &[(1u32, 4u32), (4, 7), (7, 10), (10, 13), (13, 16), (16, 20)] {
            let (mut e, mut ea, mut it, mut fail, mut cnt) = (Vec::new(), Vec::new(), Vec::new(), 0, 0);
            let mut guard = 0;
            while cnt < 25 && guard < 20000 {
                guard += 1;
                let p = rq.sample(&big, 2);
                let h = util::bfs_hops_to(&g, p[1])[p[0] as usize];
                if h < lo || h >= hi { continue; }
                cnt += 1;
                let (tr, iters) = more::ida_star(&g, p[0], p[1], 3_000_000);
                if tr.path.is_none() { fail += 1; } else { e.push(tr.expanded as f64); it.push(iters as f64); }
                ea.push(single::best_first(&g, p[0], p[1], 1.0, false).expanded as f64);
            }
            ida.push(json!({"hops": format!("{lo}–{}", hi - 1), "ida_expanded": r4(mean(&e)), "ida_iters": r4(mean(&it)), "astar_expanded": r4(mean(&ea)), "fail_pct": r4(fail as f64 / cnt.max(1) as f64 * 100.0)}));
        }
        // 全源
        let (_, fw_us) = us(|| more::floyd_warshall(&g));
        let (_, dj_us) = us(|| for s in 0..n as u32 { util::dijkstra_all(&g, s, false); });
        let (relax, bf_us) = us(|| (0..n as u32).map(|s| more::bellman_ford(&g, s).1).sum::<usize>());
        // 精确方法总览
        let mut sum_rows = Vec::new();
        let exact: Vec<(&str, f64, Box<dyn Fn(u32, u32) -> (f64, f64)>)> = vec![
            ("Dijkstra", 0.0, Box::new(|s, t| { let x = single::best_first(&g, s, t, 0.0, false); (x.expanded as f64, x.micros) })),
            ("A*", 0.0, Box::new(|s, t| { let x = single::best_first(&g, s, t, 1.0, false); (x.expanded as f64, x.micros) })),
            ("双向 Dijkstra", 0.0, Box::new(|s, t| { let x = more::bidir_dijkstra(&g, s, t); (x.expanded as f64, x.micros) })),
            ("ALT (8 地标)", alt_prep[3], Box::new(|s, t| { let x = more::astar_with(&g, s, t, |v| alt8.h(v, t)); (x.expanded as f64, x.micros) })),
            ("CH", ch.prep_ms, Box::new(|s, t| { let ((_, st), u) = us(|| ch.query(s, t)); (st as f64, u) })),
            ("Bellman-Ford（单源）", 0.0, Box::new(|s, _| { let ((_, r), u) = us(|| more::bellman_ford(&g, s)); (r as f64, u) })),
        ];
        for (nm, prep, f) in &exact {
            let (mut e, mut t) = (Vec::new(), Vec::new());
            for &(s, tt, _, _) in &qs { let (a, b) = f(s, tt); e.push(a); t.push(b); }
            sum_rows.push(json!({"name": nm, "prep_ms": r4(*prep), "expanded": r4(mean(&e)), "us": r4(mean(&t))}));
        }
        // ACO
        let mut aco_curves = Vec::new();
        for &(ants, beta) in &[(5usize, 2.0), (20, 2.0), (20, 5.0)] {
            let mut acc = vec![Vec::new(); 120];
            let mut rr = Rng::new(31);
            for k in 0..12 {
                let p = rr.sample(&big, 2);
                let d = single::best_first(&g, p[0], p[1], 0.0, false).cost;
                let res = more::aco(&g, p[0], p[1], ants, 120, 1.0, beta, 0.1, k);
                for (i, c) in res.curve.iter().enumerate() { acc[i].push((c / d - 1.0) * 100.0); }
            }
            aco_curves.push(json!({"ants": ants, "beta": beta, "gap": acc.iter().map(|v| r4(mean(v))).collect::<Vec<_>>()}));
        }
        write(out, "single2", &json!({
            "queries": qs.len(), "w_sweep": wrows, "gbfs": gbfs, "beam": brows,
            "dist_bins": bins.iter().map(|&(a, b)| if b > 500 { format!("{a}+") } else { format!("{a}–{}", b - 1) }).collect::<Vec<_>>(),
            "dist_rows": dist_rows, "alt": alt_rows, "ida": ida, "exact": sum_rows,
            "ch": {"prep_ms": r4(ch.prep_ms), "shortcuts": ch.shortcuts},
            "apsp": {"floyd_ms": r4(fw_us / 1e3), "dijkstra_ms": r4(dj_us / 1e3), "bf_ms": r4(bf_us / 1e3), "bf_relax": relax},
            "aco": aco_curves,
        }));
    }

    /* ============ 多目标 ============ */
    if run("moo") {
        println!("S2 multi-objective (NSGA-II vs exact)");
        let mut rng = Rng::new(202);
        let mut cands: Vec<(usize, u32, u32)> = Vec::new();
        for _ in 0..250 {
            let p = rng.sample(&big, 2);
            let (f, _) = pareto::pareto_front(&g, p[0], p[1], 300_000);
            cands.push((f.len(), p[0], p[1]));
        }
        cands.sort_by(|a, b| b.0.cmp(&a.0));
        let gens = 60;
        let mut hv_curves: Vec<Vec<f64>> = vec![Vec::new(); gens];
        let mut cover = Vec::new();
        let mut ws_share = Vec::new();
        let mut example = Value::Null;
        for (k, &(_, s, t)) in cands.iter().take(8).enumerate() {
            let (front, _) = pareto::pareto_front(&g, s, t, 300_000);
            let pts: Vec<(f64, f64)> = front.iter().map(|p| (p.f1, p.f2)).collect();
            let r = (pts.iter().map(|p| p.0).fold(0.0, f64::max) * 1.15, pts.iter().map(|p| p.1).fold(0.0, f64::max) + 2.0);
            let hv = moo::hypervolume(&pts, r);
            let ns = moo::nsga2(&g, &big, s, t, 40, gens, k as u64 + 1);
            for (i, f) in ns.history.iter().enumerate() { hv_curves[i].push(moo::hypervolume(f, r) / hv * 100.0); }
            let found = pts.iter().filter(|p| ns.front.iter().any(|q| (q.0 - p.0).abs() < 1e-6 && q.1 == p.1)).count();
            cover.push(found as f64 / pts.len() as f64 * 100.0);
            ws_share.push(front.iter().filter(|p| p.supported).count() as f64 / pts.len() as f64 * 100.0);
            if k == 0 {
                example = json!({"exact": front.iter().map(|p| json!({"f1": r4(p.f1), "f2": p.f2, "supported": p.supported})).collect::<Vec<_>>(),
                    "nsga": ns.front.iter().map(|p| json!({"f1": r4(p.0), "f2": p.1})).collect::<Vec<_>>(), "evals": ns.evals});
            }
        }
        write(out, "moo", &json!({"gens": gens, "hv": hv_curves.iter().map(|v| r4(mean(v))).collect::<Vec<_>>(),
            "hv_min": hv_curves.iter().map(|v| r4(v.iter().cloned().fold(f64::INFINITY, f64::min))).collect::<Vec<_>>(),
            "cover_pct": r4(mean(&cover)), "ws_pct": r4(mean(&ws_share)), "eps_pct": 100.0, "pairs": 8, "example": example}));
    }

    /* ============ MAPF ============ */
    if run("mapf") {
        println!("S3 MAPF sweeps (CBS / ECBS / PP / PIBT / LaCAM)");
        let lim = Duration::from_millis(700);
        let ns = [4usize, 8, 12, 16, 24, 32, 48, 64, 80, 96];
        let algos = ["CBS", "ECBS (w=1.2)", "ECBS (w=1.5)", "ECBS (w=2)", "PP", "PIBT", "LaCAM"];
        let mut rows = Vec::new();
        for &na in &ns {
            let mut acc: Vec<(Vec<f64>, Vec<f64>, Vec<f64>, Vec<f64>)> = vec![Default::default(); algos.len()];
            for k in 0..8u64 {
                let mut rng = Rng::new(1000 + na as u64 * 31 + k);
                let starts = rng.sample(&big, na);
                let goals = rng.sample(&big, na);
                let h: Vec<Vec<u32>> = goals.iter().map(|&t| util::bfs_hops_to(&g, t)).collect();
                let inst = Instance { starts, goals };
                let lb: f64 = (0..na).map(|i| h[i][inst.starts[i] as usize] as f64).sum();
                for (ai, nm) in algos.iter().enumerate() {
                    let (ok, soc, ms, cert) = match *nm {
                        "CBS" => { let s = cbs(&g, &inst, &h, 256, lim); (s.success, s.soc as f64, s.runtime_ms, f64::NAN) }
                        "PP" => { let s = prioritized(&g, &inst, &(0..na).collect::<Vec<_>>(), &h, &Params { tmax: 256, ..Default::default() }); (s.success, s.soc as f64, s.runtime_ms, f64::NAN) }
                        "PIBT" => { let s = pibt::pibt(&g, &inst, &h, 600, k); (s.success, s.soc as f64, s.runtime_ms, f64::NAN) }
                        "LaCAM" => { let s = pibt::lacam(&g, &inst, &h, lim, k); (s.success, s.soc as f64, s.runtime_ms, f64::NAN) }
                        _ => {
                            let w: f64 = nm.trim_start_matches("ECBS (w=").trim_end_matches(')').parse().unwrap();
                            let e = ecbs(&g, &inst, &h, w, 256, lim);
                            (e.sol.success, e.sol.soc as f64, e.sol.runtime_ms, e.sol.soc as f64 / e.lb)
                        }
                    };
                    acc[ai].0.push(if ok { 1.0 } else { 0.0 });
                    acc[ai].1.push(if ok { soc / lb } else { f64::NAN });
                    acc[ai].2.push(if ok { ms } else { lim.as_secs_f64() * 1e3 });
                    acc[ai].3.push(cert);
                }
            }
            println!("  N={na}: {:?}", acc.iter().map(|a| mean(&a.0)).collect::<Vec<_>>());
            rows.push(json!({"n": na, "rows": algos.iter().enumerate().map(|(i, nm)| json!({"algo": nm,
                "success": r4(mean(&acc[i].0)), "ratio": r4(mean(&acc[i].1)), "ratio_max": r4(pct(&acc[i].1, 1.0)),
                "ms": r4(mean(&acc[i].2)), "cert": r4(mean(&acc[i].3))})).collect::<Vec<_>>()}));
        }
        // 联合状态 A* 与 CBS：N = 1..5
        let mut joint = Vec::new();
        for na in 1..=6usize {
            let (mut je, mut jm, mut jok, mut ce, mut cm) = (Vec::new(), Vec::new(), 0, Vec::new(), Vec::new());
            for k in 0..8u64 {
                let mut rng = Rng::new(5000 + na as u64 * 7 + k);
                // 起终点都取自一个小邻域（半径 5 跳），让车辆之间真正产生交互
                let c = big[rng.below(big.len())];
                let hc = util::bfs_hops_to(&g, c);
                let ball: Vec<u32> = big.iter().copied().filter(|&v| hc[v as usize] <= 5).collect();
                if ball.len() < 2 * na { continue; }
                let pick = rng.sample(&ball, 2 * na);
                let (starts, goals) = (pick[..na].to_vec(), pick[na..].to_vec());
                let h: Vec<Vec<u32>> = goals.iter().map(|&t| util::bfs_hops_to(&g, t)).collect();
                let inst = Instance { starts, goals };
                let (s, e) = pibt::joint_astar(&g, &inst, &h, 300_000);
                je.push(e as f64); jm.push(s.runtime_ms); if s.success { jok += 1; }
                let c = cbs(&g, &inst, &h, 256, Duration::from_secs(2));
                ce.push(c.ll_expanded as f64); cm.push(c.runtime_ms);
            }
            joint.push(json!({"n": na, "joint_expanded": r4(mean(&je)), "joint_ms": r4(mean(&jm)), "joint_ok": jok, "cbs_ll": r4(mean(&ce)), "cbs_ms": r4(mean(&cm)), "count": je.len()}));
        }
        write(out, "mapf2", &json!({"ns": ns, "algos": algos, "sweep": rows, "joint": joint, "limit_ms": lim.as_millis() as u64, "instances": 8}));
    }

    /* ============ 指派 ============ */
    if run("assign") {
        println!("S4 assignment sweeps");
        let ns = [5usize, 10, 20, 40, 80, 160];
        let names = ["匈牙利", "最小费用流", "拍卖 ε=0.01", "拍卖 ε=0.1", "拍卖 ε=1", "贪心", "随机", "2-opt 局部搜索", "模拟退火", "禁忌搜索", "遗传算法"];
        let mut rows = Vec::new();
        let mut example_mat = None;
        for &na in &ns {
            let mut acc: Vec<(Vec<f64>, Vec<f64>, Vec<f64>)> = vec![Default::default(); names.len()];
            for k in 0..5u64 {
                let mut rng = Rng::new(3000 + na as u64 * 13 + k);
                let pick = rng.sample(&big, 2 * na);
                let a: Vec<Vec<f64>> = pick[..na].iter().map(|&r| { let d = util::dijkstra_all(&g, r, false); pick[na..].iter().map(|&t| d[t as usize]).collect() }).collect();
                let (opt, hu) = us(|| hungarian(&a));
                let opt_c = opt.cost;
                let mut res: Vec<(f64, f64, f64)> = Vec::new();
                res.push((opt_c, hu, f64::NAN));
                let (m, t) = us(|| om::min_cost_flow(&a)); res.push((m.cost, t, f64::NAN));
                for eps in [0.01, 0.1, 1.0] { let ((x, _), t) = us(|| om::auction(&a, eps)); res.push((x.cost, t, na as f64 * eps / opt_c * 100.0)); }
                let (x, t) = us(|| greedy(&a)); res.push((x.cost, t, f64::NAN));
                let (x, t) = us(|| om::random_assign(&a, k)); res.push((x.cost, t, f64::NAN));
                let ((x, _), t) = us(|| om::local_search(&a, greedy(&a).assign)); res.push((x.cost, t, f64::NAN));
                let (x, t) = us(|| sa::anneal(&a, 300 * na, 50.0, 0.05, k)); res.push((x.cost, t, f64::NAN));
                let ((x, _), t) = us(|| om::tabu(&a, 30 * na, (na / 4).max(3), k)); res.push((x.cost, t, f64::NAN));
                let ((x, _), t) = us(|| om::genetic(&a, 50, 400, 0.3, k)); res.push((x.cost, t, f64::NAN));
                for (i, &(c, t, b)) in res.iter().enumerate() { acc[i].0.push((c / opt_c - 1.0) * 100.0); acc[i].1.push(t / 1e3); acc[i].2.push(b); }
                if na == 40 && k == 0 { example_mat = Some(a.clone()); }
            }
            rows.push(json!({"n": na, "rows": names.iter().enumerate().map(|(i, nm)| json!({"algo": nm, "gap": r4(mean(&acc[i].0)), "gap_max": r4(pct(&acc[i].0, 1.0)), "ms": r4(mean(&acc[i].1)), "bound": r4(mean(&acc[i].2))})).collect::<Vec<_>>()}));
        }
        // 预算曲线：N=40，横轴 = 评估过的解数
        let a = example_mat.unwrap();
        let opt = hungarian(&a).cost;
        let na = a.len();
        let mut curves = Vec::new();
        let s = sa::anneal(&a, 200_000, 50.0, 0.05, 1);
        curves.push(json!({"algo": "模拟退火", "x": s.curve.iter().map(|c| c.0).collect::<Vec<_>>(), "gap": s.curve.iter().map(|c| r4((c.1 / opt - 1.0) * 100.0)).collect::<Vec<_>>()}));
        let (_, tc) = om::tabu(&a, 400, 10, 1);
        let per = na * (na - 1) / 2;
        curves.push(json!({"algo": "禁忌搜索", "x": tc.iter().map(|c| c.0 * per).collect::<Vec<_>>(), "gap": tc.iter().map(|c| r4((c.1 / opt - 1.0) * 100.0)).collect::<Vec<_>>()}));
        let (_, gc) = om::genetic(&a, 50, 4000, 0.3, 1);
        curves.push(json!({"algo": "遗传算法", "x": gc.iter().map(|c| c.0).collect::<Vec<_>>(), "gap": gc.iter().map(|c| r4((c.1 / opt - 1.0) * 100.0)).collect::<Vec<_>>()}));
        // 拍卖 ε 扫描
        let eps_rows: Vec<Value> = [0.001, 0.01, 0.1, 0.3, 1.0, 3.0, 10.0].iter().map(|&e| {
            let ((x, bids), t) = us(|| om::auction(&a, e));
            json!({"eps": e, "gap": r4((x.cost / opt - 1.0) * 100.0), "bound": r4(na as f64 * e / opt * 100.0), "bids": bids, "ms": r4(t / 1e3)})
        }).collect();
        write(out, "assign2", &json!({"ns": ns, "algos": names, "sweep": rows, "budget": curves, "auction_eps": eps_rows, "budget_n": na}));
    }

    /* ============ 强化学习 ============ */
    if run("rl") {
        println!("S5 RL applicability");
        // 终点：最大分量中到其他节点平均距离最小的节点
        let goal = *big.iter().step_by(5).min_by(|&&a, &&b| {
            let da: f64 = util::dijkstra_all(&g, a, true).iter().filter(|x| x.is_finite()).sum();
            let db: f64 = util::dijkstra_all(&g, b, true).iter().filter(|x| x.is_finite()).sum();
            da.total_cmp(&db)
        }).unwrap();
        let m = g.edges.len();
        let mut rng = Rng::new(404);
        let risky: Vec<bool> = (0..m).map(|_| rng.f64() < 0.35).collect();
        let ratio = |env: &rm::Env, pi: &[u32], vs: &[f64]| -> (f64, f64) {
            let v = rm::evaluate(env, pi);
            let st = env.states();
            let ok: Vec<f64> = st.iter().filter(|&&s| v[s as usize].is_finite()).map(|&s| v[s as usize] / vs[s as usize]).collect();
            (mean(&ok), ok.len() as f64 / st.len() as f64 * 100.0)
        };
        // E1 打滑概率
        let mut slip_rows = Vec::new();
        let mut node_gap = Value::Null;
        for &p in &[0.0, 0.1, 0.2, 0.3, 0.4, 0.5] {
            let slip: Vec<f64> = risky.iter().map(|&r| if r { p } else { 0.0 }).collect();
            let env = rm::Env::new(&g, goal, g.cost.clone(), slip.clone());
            let (vs, _) = rm::value_iteration(&env);
            let pi_rep = rm::replanning_policy(&env, &g.cost);
            let adj: Vec<f64> = (0..m).map(|e| g.cost[e] / (1.0 - slip[e]).max(0.05)).collect();
            let pi_adj = rm::replanning_policy(&env, &adj);
            let (_, pi_q) = rm::td_learn(&[&env], 20000, rm::Method::Q, 0.1, 0.2, 20000, 5);
            let (_, pi_d) = rm::td_learn(&[&env], 1500, rm::Method::Dyna(10), 0.1, 0.2, 1500, 5);
            let (a, sa_) = ratio(&env, &pi_rep, &vs);
            let (b, sb) = ratio(&env, &pi_adj, &vs);
            let (c, sc) = ratio(&env, &pi_q, &vs);
            let (d, sd) = ratio(&env, &pi_d, &vs);
            println!("  slip p={p}: replan {a:.4}, adj {b:.4}, Q {c:.4} ({sc:.0}%), Dyna {d:.4}");
            slip_rows.push(json!({"p": p, "replan": r4(a), "replan_ok": r4(sa_), "adjusted": r4(b), "adjusted_ok": r4(sb), "q": r4(c), "q_ok": r4(sc), "dyna": r4(d), "dyna_ok": r4(sd)}));
            if (p - 0.4).abs() < 1e-9 {
                let v = rm::evaluate(&env, &pi_rep);
                node_gap = json!((0..n).map(|s| if v[s].is_finite() && vs[s] > 0.0 && vs[s].is_finite() { r4(v[s] / vs[s]) } else { Value::Null }).collect::<Vec<_>>());
            }
        }
        // E2 隐藏拥堵
        let bet = theory::edge_betweenness(&g, &big);
        let mut idx: Vec<usize> = (0..m).collect();
        idx.sort_by(|&a, &b| bet[b].total_cmp(&bet[a]));
        let hot1: Vec<bool> = { let mut v = vec![false; m]; for &e in &idx[..m / 10] { v[e] = true; } v };
        let hot2: Vec<bool> = { let mut v = vec![false; m]; for &e in &idx[m / 10..m / 5] { v[e] = true; } v };
        let true_cost = |hot: &[bool], mult: f64| -> Vec<f64> { (0..m).map(|e| if hot[e] { g.cost[e] * mult } else { g.cost[e] }).collect() };
        let mut mis_rows = Vec::new();
        for &mult in &[1.0, 1.5, 2.0, 3.0, 5.0, 8.0] {
            let env = rm::Env::new(&g, goal, true_cost(&hot1, mult), vec![0.0; m]);
            let (vs, _) = rm::value_iteration(&env);
            let pi_nom = rm::replanning_policy(&env, &g.cost);
            let (_, pi_q) = rm::td_learn(&[&env], 10000, rm::Method::Q, 0.3, 0.2, 10000, 6);
            let (a, _) = ratio(&env, &pi_nom, &vs);
            let (c, sc) = ratio(&env, &pi_q, &vs);
            mis_rows.push(json!({"m": mult, "nominal": r4(a), "q": r4(c), "q_ok": r4(sc)}));
        }
        // E3 样本效率（m=3）
        let env3 = rm::Env::new(&g, goal, true_cost(&hot1, 3.0), vec![0.0; m]);
        let vs3 = rm::value_iteration(&env3).0;
        let nom3 = ratio(&env3, &rm::replanning_policy(&env3, &g.cost), &vs3).0;
        let mut learn = Vec::new();
        for (nm, meth) in [("Q-learning", rm::Method::Q), ("SARSA", rm::Method::Sarsa), ("Expected SARSA", rm::Method::ExpSarsa), ("Dyna-Q (k=5)", rm::Method::Dyna(5)), ("Dyna-Q (k=20)", rm::Method::Dyna(20))] {
            let (c, _) = rm::td_learn(&[&env3], 2500, meth, 0.3, 0.2, 100, 7);
            learn.push(json!({"algo": nm, "episodes": c.episodes, "steps": c.steps, "ratio": c.ratio.iter().map(|&x| r4(x)).collect::<Vec<_>>(), "success": c.success.iter().map(|&x| r4(x * 100.0)).collect::<Vec<_>>()}));
        }
        // E4 非平稳
        let envA = rm::Env::new(&g, goal, true_cost(&hot1, 4.0), vec![0.0; m]);
        let envB = rm::Env::new(&g, goal, true_cost(&hot2, 4.0), vec![0.0; m]);
        let (cq, _) = rm::td_learn(&[&envA, &envB], 2000, rm::Method::Q, 0.3, 0.2, 100, 8);
        let vA = rm::value_iteration(&envA).0;
        let vB = rm::value_iteration(&envB).0;
        let nomA = ratio(&envA, &rm::replanning_policy(&envA, &g.cost), &vA).0;
        let nomB = ratio(&envB, &rm::replanning_policy(&envB, &g.cost), &vB).0;
        let staleB = ratio(&envB, &rm::replanning_policy(&envB, &envA.cost), &vB).0;
        // E5 决策延迟
        let env0 = rm::Env::new(&g, goal, g.cost.clone(), vec![0.0; m]);
        let (_, piq) = rm::td_learn(&[&env0], 2000, rm::Method::Q, 0.3, 0.2, 2000, 9);
        let st = env0.states();
        let qs: Vec<u32> = (0..20000).map(|i| st[i % st.len()]).collect();
        let (_, t_lookup) = us(|| qs.iter().map(|&s| piq[s as usize] as u64).sum::<u64>());
        let mut srch = Searcher::new(n);
        let (_, t_astar) = us(|| for &s in &qs { srch.search(&g, s, goal, |_| false); });
        let (_, t_tree) = us(|| util::dijkstra_all(&g, goal, true));
        // VI vs PI（p = 0.3）
        let slip3: Vec<f64> = risky.iter().map(|&r| if r { 0.3 } else { 0.0 }).collect();
        let envp = rm::Env::new(&g, goal, g.cost.clone(), slip3);
        let ((_, sweeps), t_vi) = us(|| rm::value_iteration(&envp));
        let ((_, it), t_pi) = us(|| rm::policy_iteration(&envp, rm::replanning_policy(&envp, &g.cost)));
        write(out, "rl2", &json!({
            "goal": goal, "risky": risky.iter().filter(|&&x| x).count(), "slip": slip_rows, "node_gap_p04": node_gap,
            "risky_edges": risky.iter().enumerate().filter(|(_, &r)| r).map(|(e, _)| e).collect::<Vec<_>>(),
            "mismatch": mis_rows, "hot_edges": idx[..m / 10].to_vec(), "hot2_edges": idx[m / 10..m / 5].to_vec(),
            "learn": learn, "learn_nominal": r4(nom3),
            "nonstat": {"episodes": cq.episodes, "ratio": cq.ratio.iter().map(|&x| r4(x)).collect::<Vec<_>>(), "switch": 2000,
                        "nominalA": r4(nomA), "nominalB": r4(nomB), "staleB": r4(staleB)},
            "latency": {"lookup_us": r4(t_lookup / qs.len() as f64), "astar_us": r4(t_astar / qs.len() as f64), "tree_us": r4(t_tree)},
            "vi_pi": {"vi_sweeps": sweeps, "vi_ms": r4(t_vi / 1e3), "pi_iters": it, "pi_ms": r4(t_pi / 1e3)},
        }));
    }
}
