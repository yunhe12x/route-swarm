use route_core::algo::{dynamic, single, util};
use route_core::mapf::{cbs::cbs, find_conflicts, pp::prioritized, reservation, st_astar::Params, Instance};
use route_core::opt::assign::{greedy, hungarian};
use route_core::rl::qlearn;
use route_core::rng::Rng;
use route_core::*;
use std::time::Duration;

fn map() -> Graph {
    load_map_json(concat!(env!("CARGO_MANIFEST_DIR"), "/data/map_HFPD_1_3qc.json"), 0).unwrap()
}

#[test]
fn single_search_optimality() {
    let g = map();
    let (_, comps) = util::scc(&g);
    let mut rng = Rng::new(1);
    for _ in 0..200 {
        let p = rng.sample(&comps[0], 2);
        let d = single::best_first(&g, p[0], p[1], 0.0, false);
        let a = single::best_first(&g, p[0], p[1], 1.0, false);
        let w = single::best_first(&g, p[0], p[1], 2.0, false);
        let b = single::bfs(&g, p[0], p[1], false);
        assert!((d.cost - a.cost).abs() < 1e-9);
        assert!(a.expanded <= d.expanded);
        assert!(w.cost <= 2.0 * d.cost + 1e-9);
        assert!(b.hops <= a.hops);
    }
}

#[test]
fn dstar_lite_matches_astar() {
    let g = map();
    let (_, comps) = util::scc(&g);
    let mut rng = Rng::new(2);
    for _ in 0..30 {
        let p = rng.sample(&comps[0], 2);
        if let Some(sc) = dynamic::run_scenario(&g, p[0], p[1], 5, 3) {
            for ev in &sc.events {
                let pc: f64 = ev.path.windows(2).map(|w| {
                    let e = util::edge_between(&g, &g.cost, w[0], w[1]).unwrap();
                    g.cost[e as usize]
                }).sum();
                assert!((pc - ev.new_cost).abs() < 1e-6, "path cost {pc} vs {}", ev.new_cost);
                assert!(!ev.path.windows(2).any(|w| util::edge_between(&g, &g.cost, w[0], w[1]) == Some(ev.blocked_edge)));
            }
        }
    }
}

fn instance(g: &Graph, n: usize, seed: u64) -> (Instance, Vec<Vec<u32>>) {
    let (_, comps) = util::scc(g);
    let mut rng = Rng::new(seed);
    let starts = rng.sample(&comps[0], n);
    let goals = rng.sample(&comps[0], n);
    let h = goals.iter().map(|&t| util::bfs_hops_to(g, t)).collect();
    (Instance { starts, goals }, h)
}

#[test]
fn mapf_solutions_are_valid_and_cbs_optimal() {
    let g = map();
    for seed in 0..6 {
        let (inst, h) = instance(&g, 8, seed);
        let lb = reservation::independent(&g, &inst, &h).soc;
        let order: Vec<usize> = (0..8).collect();
        let pp = prioritized(&g, &inst, &order, &h, &Params::default());
        let c = cbs(&g, &inst, &h, 512, Duration::from_secs(10));
        assert!(c.success, "cbs failed: {}", c.note);
        assert!(find_conflicts(&c.paths, true).is_empty());
        assert!(c.soc >= lb);
        if pp.success {
            assert!(find_conflicts(&pp.paths, true).is_empty());
            assert!(c.soc <= pp.soc, "CBS {} > PP {}", c.soc, pp.soc);
        }
        let ex = reservation::execute(&g, &inst, &h, 2000);
        assert!(find_conflicts(&ex.paths, true).iter().all(|c| !matches!(c, route_core::mapf::Conflict::Vertex { .. })));
        for (i, p) in c.paths.iter().enumerate() {
            assert_eq!(p[0], inst.starts[i]);
            assert_eq!(*p.last().unwrap(), inst.goals[i]);
            for w in p.windows(2) {
                assert!(w[0] == w[1] || util::edge_between(&g, &g.cost, w[0], w[1]).is_some());
            }
        }
    }
}

#[test]
fn hungarian_is_optimal() {
    let mut rng = Rng::new(3);
    for n in 1..=7 {
        let a: Vec<Vec<f64>> = (0..n).map(|_| (0..n).map(|_| (rng.below(100)) as f64).collect()).collect();
        let h = hungarian(&a);
        // 暴力枚举全排列
        let mut perm: Vec<usize> = (0..n).collect();
        let mut best = f64::INFINITY;
        fn rec(k: usize, p: &mut Vec<usize>, a: &[Vec<f64>], best: &mut f64) {
            if k == p.len() {
                *best = best.min((0..p.len()).map(|i| a[i][p[i]]).sum());
                return;
            }
            for i in k..p.len() {
                p.swap(k, i);
                rec(k + 1, p, a, best);
                p.swap(k, i);
            }
        }
        rec(0, &mut perm, &a, &mut best);
        assert!((h.cost - best).abs() < 1e-9);
        assert!((h.dual - best).abs() < 1e-6, "dual certificate");
        assert!(greedy(&a).cost >= best - 1e-9);
    }
}

#[test]
fn value_iteration_converges() {
    let g = map();
    let (_, comps) = util::scc(&g);
    let vi = qlearn::value_iteration(&g, comps[0][0], 2000);
    assert_eq!(*vi.last().unwrap(), 1.0);
}
