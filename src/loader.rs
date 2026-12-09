//! 文件格式适配层：只负责把地图 JSON 转为通用 Graph。
//! 新格式只需再写一个 loader，算法层不变。

use crate::graph::{EdgeAttr, Graph, NodeAttr};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MapFile {
    #[allow(dead_code)]
    map_code: Option<String>,
    floor_list: Vec<Floor>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Floor {
    #[allow(dead_code)]
    floor_level: i64,
    node_list: Vec<RawNode>,
    edge_list: Vec<RawEdge>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawNode {
    node_label: String,
    x_coordinate: f64,
    y_coordinate: f64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawEdge {
    begin_node_label: String,
    end_node_label: String,
    edge_length: f64,
    #[serde(default = "one")]
    edge_weight: f64,
    #[serde(default)]
    max_velocity: f64,
    #[serde(default)]
    status: i64,
}
fn one() -> f64 {
    1.0
}

/// 读取地图文件，返回指定楼层（默认第 0 个）的图。
/// 边按有向处理（文件里双向路已拆成两条），status != 0 的边忽略。
pub fn load_map_json(path: &str, floor_idx: usize) -> Result<Graph, String> {
    let text = std::fs::read(path).map_err(|e| format!("{path}: {e}"))?;
    load_map_bytes(&text, floor_idx)
}

pub fn load_map_bytes(bytes: &[u8], floor_idx: usize) -> Result<Graph, String> {
    let m: MapFile = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
    let f = m.floor_list.into_iter().nth(floor_idx).ok_or("floor index out of range")?;
    let mut labels = Vec::with_capacity(f.node_list.len());
    let mut nodes = Vec::with_capacity(f.node_list.len());
    for n in f.node_list {
        labels.push(n.node_label);
        nodes.push(NodeAttr { x: n.x_coordinate, y: n.y_coordinate });
    }
    let idx: std::collections::HashMap<&str, u32> =
        labels.iter().enumerate().map(|(i, l)| (l.as_str(), i as u32)).collect();
    let mut edges = Vec::with_capacity(f.edge_list.len());
    for e in f.edge_list {
        if e.status != 0 {
            continue;
        }
        let (Some(&s), Some(&d)) = (idx.get(e.begin_node_label.as_str()), idx.get(e.end_node_label.as_str())) else {
            continue; // 悬挂边
        };
        edges.push(EdgeAttr { src: s, dst: d, length: e.edge_length, weight: e.edge_weight, max_velocity: e.max_velocity });
    }
    Ok(Graph::from_parts(labels, nodes, edges))
}
