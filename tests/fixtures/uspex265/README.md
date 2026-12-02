# USPEX 26.5 文件兼容性

官方 EX01–EX13 来自 USPEX_265_examples。inventory.json 列出各示例 reference 目录的文件名，并记录抽样表头、首条 POSCAR 标题。EX 目录保留输入、表头以及真实数据行，按结构编号追加相关 Individuals 和 POSCAR。它们是格式测试子集，不能用于复算完整凸包。

| 样本 | 实际表现 | 对应处理 |
|---|---|---|
| EX01–EX04、EX08 固定组成晶体 | 简表给出总能量，扩展表另给每原子能量、密度。筛选表有下划线拼写 | 复用现有结构读取，按编号和组成补充扩展字段，识别 good_structures |
| EX05 可变公式单元数 | 同一化学计量可对应不同原子数 | 保留原子数，沿用固定化学计量处理 |
| EX06、EX07 变组成晶体 | extended_convex_hull 和 Individuals 可包含不同结构 | 继续按全局编号合并 |
| EX09、EX10 分子晶体，EX13 约束晶胞 | 样本可通过现有结构表和 POSCAR 入口导入 | 使用真实样本回归 |
| EX11 固定团簇，EX12 范围组成团簇 | 002 曾被判为固定组成。best_clusters 和 magic_clusters 含 Best_ID、总能量、二阶差、星号与缺失邻居 | 识别 002，按 Best_ID 关联，保留精确组成和不完整标记 |
| legacy-MgTiH | NewNewNew 上 10 GPa 的 USPEX 10.5.0 结果，保留排名第 1、2、3 层各一个结构。旧表以 Pareto、ID 起始 | 沿用旧解析器与二维图 |
| dual、triple 的 gen1 与 results1 | EX02 派生的 Si₈ 单步 MatterSim 弛豫，种群和初代均为 6，5 代。默认生成 Pareto_ranking 和 pareto.png | 保存首代与末代，按 Number、Generation、Front 和原始目标值解析。按目标数绘制二维或三维 |
| dual-tsv、triple-tsv | 在独立单代计算中用原生 YAML 增加 TSV 写出器，同一次运行保存定宽文本和精度更高的 TSV | 共用列解析，保留 TSV 数值精度 |

NewNewNew 作业 2069876 验证单结构弛豫；2069879 和 2069880 为五代双、三目标；2069882 和 2069883 为原生 TSV 对照。五个作业均正常退出。TSV 对照与五代默认运行分别取样。

三目标输入为 `energy -density a_order`。输出声明的三个轴依次为 `e_above_hull, eV/block (min)`、`density, g/cm³ (max)`、`a_order (min)`。优化方向用于解释，图表均保留排名文件的原值。首代和末代各含 6 和 30 条代表结构记录。

回归入口为 `npm test` 中的 uspex265Checks.ts。浏览器使用真实文件上传，核对图中的系列及图页导出的 CSV。比较覆盖两个目标数的首代、第五代和 TSV，一共 84 条排名记录，包括重复出现于不同快照中的结构。
