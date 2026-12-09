//! 新增算法的正确性测试：精确算法与 Dijkstra / 匈牙利 / CBS 对拍，近似算法检查理论界与可行性。
use route_core::algo::{more, moo, pareto, single, util};
use route_core::mapf::{cbs::cbs, ecbs::ecbs, find_conflicts, pibt, Instance};
use route_core::opt::{assign::hungarian, more as om};
use route_core::rl::more as rm;
use route_core::rng::Rng;
use route_core::*;
use std::time::Duration;

fn map() -> Graph {
    load_map_json(concat!(env!("CARGO_MANIFEST_DIR"), "/data/map_HFPD_1_3qc.json"), 0).unwrap()
}

#[test]
fn exact_single_source_algorithms_agree() {
    let g = map();
    let (_, comps) = util::scc(&g);
    let big = &comps[0];
    let alt = more::Alt::new(&g, big, 8);
    let ch = more::Ch::new(&g);
    let fw = more::floyd_warshall(&g);
    let n = g.num_nodes();
    let mut rng = Rng::new(5);
    for _ in 0..150 {
        let p = rng.sample(big, 2);
        let (s, t) = (p[0], p[1]);
        let d = single::best_first(&g, s, t, 0.0, false).cost;
        let (bf, _) = more::bellman_ford(&g, s);
        assert!((bf[t as usize] - d).abs() < 1e-6, "BF");
        assert!((more::bidir_dijkstra(&g, s, t).cost - d).abs() < 1e-6, "bidir");
        let a = more::astar_with(&g, s, t, |v| alt.h(v, t));
        assert!((a.cost - d).abs() < 1e-6, "ALT");
        assert!((ch.query(s, t).0 - d).abs() < 1e-6, "CH {} vs {}", ch.query(s, t).0, d);
        assert!((fw[s as usize * n + t as usize] - d).abs() < 1e-6, "FW");
        assert!(more::gbfs(&g, s, t).cost >= d - 1e-9);
        let b = more::beam(&g, s, t, 8);
        if b.path.is_some() {
            assert!(b.cost >= d - 1e-9);
        }
    }
    // IDA*：短查询上与 Dijkstra 一致
    let mut done = 0;
    for _ in 0..400 {
        let p = rng.sample(big, 2);
        let hops = util::bfs_hops_to(&g, p[1])[p[0] as usize];
        if hops > 8 {
            continue;
        }
        let (tr, _) = more::ida_star(&g, p[0], p[1], 2_000_000);
        if let Some(_) = tr.path {
            let d = single::best_first(&g, p[0], p[1], 0.0, false).cost;
            assert!((tr.cost - d).abs() < 1e-6, "IDA* {} vs {}", tr.cost, d);
            done += 1;
        }
    }
    assert!(done > 10);
}

#[test]
fn aco_and_nsga_are_feasible() {
    let g = map();
    let (_, comps) = util::scc(&g);
    let mut rng = Rng::new(8);
    let p = rng.sample(&comps[0], 2);
    let d = single::best_first(&g, p[0], p[1], 0.0, false).cost;
    let r = more::aco(&g, p[0], p[1], 10, 30, 1.0, 3.0, 0.1, 1);
    assert!(r.cost >= d - 1e-9 && r.cost.is_finite());
    let (front, _) = pareto::pareto_front(&g, p[0], p[1], 200_000);
    let ns = moo::nsga2(&g, &comps[0], p[0], p[1], 30, 20, 3);
    // 近似前沿中的每个点都不能严格支配精确前沿上的点
    for &(a, b) in &ns.front {
        assert!(!front.iter().any(|q| a < q.f1 - 1e-6 && b <= q.f2) , "NSGA point dominates exact front");
    }
}

fn inst(g: &Graph, n: usize, seed: u64) -> (Instance, Vec<Vec<u32>>) {
    let (_, comps) = util::scc(g);
    let mut rng = Rng::new(seed);
    let starts = rng.sample(&comps[0], n);
    let goals = rng.sample(&comps[0], n);
    let h = goals.iter().map(|&t| util::bfs_hops_to(g, t)).collect();
    (Instance { starts, goals }, h)
}

fn valid(inst: &Instance, paths: &[Vec<u32>], g: &Graph) {
    assert!(find_conflicts(paths, true).is_empty(), "conflict");
    for (i, p) in paths.iter().enumerate() {
        assert_eq!(p[0], inst.starts[i]);
        assert_eq!(*p.last().unwrap(), inst.goals[i]);
        for w in p.windows(2) {
            let mut ok = w[0] == w[1];
            g.for_each_neighbor(w[0], |v, _, _| ok |= v == w[1]);
            assert!(ok, "not an edge");
        }
    }
}

#[test]
fn mapf_new_solvers() {
    let g = map();
    for seed in 1..6 {
        let (ins, h) = inst(&g, 6, seed);
        let c = cbs(&g, &ins, &h, 256, Duration::from_secs(5));
        for w in [1.2, 2.0] {
            let e = ecbs(&g, &ins, &h, w, 256, Duration::from_secs(5));
            if e.sol.success {
                valid(&ins, &e.sol.paths, &g);
                assert!(e.sol.soc as f64 <= w * e.lb + 1e-9, "ECBS bound");
                if c.success {
                    assert!(e.lb <= c.soc as f64 + 1e-9, "ECBS lb ≤ OPT");
                    assert!(e.sol.soc as f64 <= w * c.soc as f64 + 1e-9);
                }
            }
        }
        let p = pibt::pibt(&g, &ins, &h, 500, seed);
        if p.success {
            valid(&ins, &p.paths, &g);
        }
        let l = pibt::lacam(&g, &ins, &h, Duration::from_secs(5), seed);
        assert!(l.success, "LaCAM should solve small instances");
        valid(&ins, &l.paths, &g);
    }
    // 联合 A*：2 台车时 SOC 不劣于 CBS 的下界（代价模型略不同，只检查有效性）
    let (ins, h) = inst(&g, 2, 9);
    let (j, _) = pibt::joint_astar(&g, &ins, &h, 2_000_000);
    assert!(j.success);
    valid(&ins, &j.paths, &g);
}

#[test]
fn assignment_variants() {
    let mut rng = Rng::new(4);
    for n in [5, 12, 30] {
        let a: Vec<Vec<f64>> = (0..n).map(|_| (0..n).map(|_| (rng.f64() * 100.0).round()).collect()).collect();
        let h = hungarian(&a);
        let mcf = om::min_cost_flow(&a);
        assert!((mcf.cost - h.cost).abs() < 1e-6, "MCF {} vs {}", mcf.cost, h.cost);
        let eps = 0.5 / n as f64; // 整数代价且 ε < 1/n ⇒ 精确
        let (au, _) = om::auction(&a, eps);
        assert!(au.cost <= h.cost + n as f64 * eps + 1e-9);
        assert!((au.cost - h.cost).abs() < 1e-6, "auction exact for integer costs");
        let (au2, _) = om::auction(&a, 5.0);
        assert!(au2.cost <= h.cost + n as f64 * 5.0 + 1e-9);
        for x in [om::local_search(&a, om::random_assign(&a, 1).assign).0, om::tabu(&a, 200, 7, 1).0, om::genetic(&a, 40, 100, 0.3, 1).0] {
            let mut s = x.assign.clone();
            s.sort();
            assert_eq!(s, (0..n).collect::<Vec<_>>());
            assert!(x.cost >= h.cost - 1e-9);
        }
    }
}

#[test]
fn rl_policy_iteration_matches_vi() {
    let g = map();
    let (_, comps) = util::scc(&g);
    let goal = comps[0][17];
    let mut rng = Rng::new(3);
    let slip: Vec<f64> = (0..g.edges.len()).map(|_| if rng.f64() < 0.3 { 0.3 } else { 0.0 }).collect();
    let env = rm::Env::new(&g, goal, g.cost.clone(), slip);
    let (v, _) = rm::value_iteration(&env);
    let init = rm::replanning_policy(&env, &g.cost);
    let (pi, _) = rm::policy_iteration(&env, init.clone());
    let vp = rm::evaluate(&env, &pi);
    let vr = rm::evaluate(&env, &init);
    for s in env.states() {
        assert!((vp[s as usize] - v[s as usize]).abs() < 1e-5, "PI vs VI at {s}");
        assert!(vr[s as usize] >= v[s as usize] - 1e-6, "replanning not better than optimum");
    }
    // 无打滑时，重规划策略 = 最优
    let env0 = rm::Env::new(&g, goal, g.cost.clone(), vec![0.0; g.edges.len()]);
    let (v0, _) = rm::value_iteration(&env0);
    let r0 = rm::evaluate(&env0, &rm::replanning_policy(&env0, &g.cost));
    for s in env0.states() {
        assert!((r0[s as usize] - v0[s as usize]).abs() < 1e-6);
    }
}
