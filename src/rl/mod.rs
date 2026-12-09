//! 强化学习：把单车最短路写成确定性 MDP，
//! more：随机转移 / 隐藏拥堵 / 非平稳环境下的值迭代、策略迭代、Q-learning、SARSA、Expected SARSA、Dyna-Q。
//! 用 Q-learning（无模型）与值迭代（有模型，Bellman 最优算子）求解并与 Dijkstra 最优解对比。
pub mod more;
pub mod qlearn;
