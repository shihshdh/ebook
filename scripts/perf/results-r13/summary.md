
### baseline-r13（A=3781fae）

| 版本 | 夹具 | 场景 | 帧数 | p95 ms | p99 ms | 最长 ms | >33.4ms 帧 | LongTask 阻塞 ms | LoAF 阻塞 ms | style/layout 尾段 ms |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| baseline | strip | entry | 81 | 9.9 | 76.6 | 76.6 | 2 | 21 | 23.1 | 0 |
| baseline | strip | scroll | 5568 | 3.7 | 6.7 | 70 | 2 | 0 | 0 | 3.4 |
| baseline | strip | chrome | 740 | 6.7 | 10 | 40 | 2 | 0 | 0 | 0 |
| baseline | page | entry | 86 | 6.6 | 59.9 | 59.9 | 1 | 9 | 11.5 | 0.1 |
| baseline | page | turns | 1255 | 6.4 | 16.8 | 40.1 | 1 | 0 | 0 | 0 |
| baseline | page | chrome | 736 | 6.7 | 10.2 | 33.5 | 1 | 0 | 0 | 0 |

### memo-ab（A=3781fae）

| 版本 | 夹具 | 场景 | 帧数 | p95 ms | p99 ms | 最长 ms | >33.4ms 帧 | LongTask 阻塞 ms | LoAF 阻塞 ms | style/layout 尾段 ms |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| baseline | strip | entry | 84 | 13.7 | 70 | 70 | 2 | 19 | 20.6 | 0 |
| baseline | strip | scroll | 5487 | 3.8 | 6.7 | 66.5 | 1 | 0 | 0 | 3.8 |
| baseline | strip | chrome | 717 | 6.7 | 13.4 | 53.3 | 2 | 0 | 3.2 | 0 |
| baseline | page | entry | 88 | 3.8 | 56.7 | 56.7 | 1 | 0 | 3 | 0 |
| baseline | page | turns | 1259 | 3.9 | 16.7 | 36.6 | 2 | 0 | 0 | 0 |
| baseline | page | chrome | 738 | 6.7 | 10.1 | 36.6 | 1 | 0 | 0 | 0 |
| candidate | strip | entry | 84 | 10 | 56.7 | 56.7 | 2 | 4 | 5.4 | 0.2 |
| candidate | strip | scroll | 5538 | 3.7 | 6.7 | 66.6 | 1 | 0 | 0 | 3.4 |
| candidate | strip | chrome | 721 | 6.7 | 10.4 | 46.7 | 1 | 0 | 0 | 0 |
| candidate | page | entry | 87 | 6.6 | 56.6 | 56.6 | 1 | 4 | 5.8 | 0 |
| candidate | page | turns | 1258 | 4 | 16.8 | 33.3 | 0 | 0 | 0 | 0 |
| candidate | page | chrome | 718 | 6.7 | 10.2 | 36.7 | 1 | 0 | 0 | 0 |

### publication-ab（A=memo-only）

| 版本 | 夹具 | 场景 | 帧数 | p95 ms | p99 ms | 最长 ms | >33.4ms 帧 | LongTask 阻塞 ms | LoAF 阻塞 ms | style/layout 尾段 ms |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| baseline | strip | entry | 84 | 10 | 76.7 | 76.7 | 2 | 16 | 18.2 | 20.2 |
| baseline | strip | scroll | 5528 | 3.7 | 6.7 | 73.3 | 1 | 0 | 0 | 4.4 |
| baseline | strip | chrome | 735 | 6.7 | 10.1 | 46.6 | 1 | 0 | 0 | 0 |
| baseline | page | entry | 86 | 6.3 | 59.9 | 59.9 | 1 | 9 | 11.5 | 0 |
| baseline | page | turns | 1258 | 3.8 | 16.7 | 36.6 | 1 | 0 | 0 | 0 |
| baseline | page | chrome | 734 | 6.7 | 10.7 | 36.7 | 1 | 0 | 0 | 0 |
| candidate | strip | entry | 87 | 9.9 | 56.7 | 56.7 | 2 | 5 | 7.4 | 0.1 |
| candidate | strip | scroll | 5549 | 3.7 | 6.7 | 53.3 | 1 | 0 | 0 | 0 |
| candidate | strip | chrome | 726 | 6.7 | 10.1 | 40.1 | 1 | 0 | 0 | 0 |
| candidate | page | entry | 88 | 6.6 | 69.9 | 69.9 | 1 | 18 | 19.4 | 0 |
| candidate | page | turns | 1257 | 4.1 | 16.7 | 43.4 | 1 | 0 | 0 | 0 |
| candidate | page | chrome | 724 | 6.7 | 10.1 | 43.3 | 1 | 0 | 0 | 0 |

### final-ab（A=3781fae）

| 版本 | 夹具 | 场景 | 帧数 | p95 ms | p99 ms | 最长 ms | >33.4ms 帧 | LongTask 阻塞 ms | LoAF 阻塞 ms | style/layout 尾段 ms |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| baseline | strip | entry | 83 | 13.3 | 56.7 | 56.7 | 1 | 2 | 3.8 | 0.2 |
| baseline | strip | scroll | 5596 | 3.5 | 6.7 | 80 | 1 | 0 | 0 | 5 |
| baseline | strip | chrome | 758 | 6.7 | 10 | 56.8 | 2 | 1 | 5.8 | 0.2 |
| baseline | page | entry | 87 | 3.7 | 60 | 60 | 1 | 5 | 8 | 0 |
| baseline | page | turns | 1242 | 3.6 | 16.7 | 36.7 | 2 | 0 | 0 | 0 |
| baseline | page | chrome | 749 | 6.6 | 10.1 | 33.4 | 0 | 0 | 0 | 0 |
| candidate | strip | entry | 85 | 7 | 56.6 | 56.6 | 2 | 6 | 8.6 | 0 |
| candidate | strip | scroll | 5583 | 3.5 | 6.7 | 56.8 | 1 | 0 | 0 | 0 |
| candidate | strip | chrome | 759 | 6.6 | 10.1 | 36.7 | 1 | 0 | 0 | 0 |
| candidate | page | entry | 84 | 6.7 | 56.6 | 56.6 | 1 | 7 | 8.4 | 0 |
| candidate | page | turns | 1252 | 3.7 | 16.7 | 40 | 1 | 0 | 0 | 0 |
| candidate | page | chrome | 740 | 6.7 | 13.3 | 36.7 | 1 | 0 | 0 | 0 |
