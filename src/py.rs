//! Python 绑定：暴露 Graph（数据接口）+ A*，并把 CSR/属性数组导出，
//! 便于 Python 算法层直接拿数据做自己的处理（networkx/numpy/scipy 等）。

use crate::{astar::Searcher, graph::*, loader};
use pyo3::exceptions::{PyKeyError, PyValueError};
use pyo3::prelude::*;
use std::collections::HashSet;

#[pyclass(name = "Graph", module = "route_core")]
pub struct PyGraph {
    g: Graph,
    searcher: Searcher,
}

impl PyGraph {
    fn wrap(g: Graph) -> Self {
        let n = g.num_nodes();
        PyGraph { g, searcher: Searcher::new(n) }
    }
    fn id(&self, label: &str) -> PyResult<u32> {
        self.g.id(label).ok_or_else(|| PyKeyError::new_err(label.to_string()))
    }
}

#[pymethods]
impl PyGraph {
    /// 从地图 JSON 加载
    #[staticmethod]
    #[pyo3(signature = (path, floor=0))]
    fn from_json(path: &str, floor: usize) -> PyResult<Self> {
        loader::load_map_json(path, floor).map(Self::wrap).map_err(PyValueError::new_err)
    }

    /// 从原始数组建图（通用接口，不依赖任何文件格式）
    #[staticmethod]
    #[pyo3(signature = (labels, xs, ys, src, dst, length, weight=None))]
    fn from_arrays(
        labels: Vec<String>, xs: Vec<f64>, ys: Vec<f64>,
        src: Vec<u32>, dst: Vec<u32>, length: Vec<f64>, weight: Option<Vec<f64>>,
    ) -> PyResult<Self> {
        let n = labels.len();
        if xs.len() != n || ys.len() != n || src.len() != dst.len() || src.len() != length.len() {
            return Err(PyValueError::new_err("array length mismatch"));
        }
        if src.iter().chain(&dst).any(|&i| i as usize >= n) {
            return Err(PyValueError::new_err("node index out of range"));
        }
        let nodes = xs.iter().zip(&ys).map(|(&x, &y)| NodeAttr { x, y }).collect();
        let edges = (0..src.len())
            .map(|i| EdgeAttr {
                src: src[i], dst: dst[i], length: length[i],
                weight: weight.as_ref().map_or(1.0, |w| w[i]), max_velocity: 0.0,
            })
            .collect();
        Ok(Self::wrap(Graph::from_parts(labels, nodes, edges)))
    }

    #[getter] fn num_nodes(&self) -> usize { self.g.num_nodes() }
    #[getter] fn num_edges(&self) -> usize { self.g.edges.len() }
    #[getter] fn labels(&self) -> Vec<String> { self.g.labels.clone() }
    fn node_id(&self, label: &str) -> PyResult<u32> { self.id(label) }

    /// (xs, ys)
    fn node_xy(&self) -> (Vec<f64>, Vec<f64>) {
        (self.g.nodes.iter().map(|n| n.x).collect(), self.g.nodes.iter().map(|n| n.y).collect())
    }
    /// (src, dst, length, weight, cost)，下标即 edge id
    fn edge_arrays(&self) -> (Vec<u32>, Vec<u32>, Vec<f64>, Vec<f64>, Vec<f64>) {
        let e = &self.g.edges;
        (e.iter().map(|e| e.src).collect(), e.iter().map(|e| e.dst).collect(),
         e.iter().map(|e| e.length).collect(), e.iter().map(|e| e.weight).collect(), self.g.cost.clone())
    }
    /// CSR (offsets, adj_dst, adj_edge)
    fn csr(&self) -> (Vec<u32>, Vec<u32>, Vec<u32>) {
        (self.g.offsets.clone(), self.g.adj_dst.clone(), self.g.adj_edge.clone())
    }
    /// 覆盖边代价（如 Python 算法层算出的拥堵代价），inf 表示禁行
    fn set_costs(&mut self, cost: Vec<f64>) -> PyResult<()> {
        if cost.len() != self.g.edges.len() { return Err(PyValueError::new_err("length mismatch")); }
        self.g.set_costs(cost);
        Ok(())
    }

    /// A* 规划。返回 dict: nodes(label 列表), edges(edge id), cost, expanded；不可达返回 None。
    #[pyo3(signature = (start, goal, blocked_edges=None))]
    fn astar(&mut self, py: Python<'_>, start: &str, goal: &str, blocked_edges: Option<Vec<u32>>)
        -> PyResult<Option<PyObject>> {
        let (s, t) = (self.id(start)?, self.id(goal)?);
        let blocked: HashSet<u32> = blocked_edges.unwrap_or_default().into_iter().collect();
        let Self { g, searcher } = self;
        let r = py.allow_threads(|| searcher.search(g, s, t, |e| blocked.contains(&e)));
        let Some(p) = r else { return Ok(None) };
        let d = pyo3::types::PyDict::new(py);
        d.set_item("nodes", p.nodes.iter().map(|&i| g.labels[i as usize].clone()).collect::<Vec<_>>())?;
        d.set_item("edges", p.edges)?;
        d.set_item("cost", p.cost)?;
        d.set_item("expanded", p.expanded)?;
        Ok(Some(d.into_any().unbind()))
    }

    /// 批量 A*（id 版本，避免逐次跨语言开销）。返回每对的 cost（不可达为 inf）。
    fn astar_batch_cost(&mut self, py: Python<'_>, pairs: Vec<(u32, u32)>) -> Vec<f64> {
        let Self { g, searcher } = self;
        py.allow_threads(|| {
            pairs.iter()
                .map(|&(a, b)| searcher.search(g, a, b, |_| false).map_or(f64::INFINITY, |p| p.cost))
                .collect()
        })
    }
}

#[pymodule]
fn route_core(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_class::<PyGraph>()
}
