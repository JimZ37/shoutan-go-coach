# 本地围棋引擎

`katago.exe` 与同目录 DLL 来自未经修改的 KataGo v1.16.5 Windows x64 Eigen CPU 发行包。上游包 SHA-256 为 `02c0dd2417939bf891988f7106e4776e513c2a198e2338bd42aa826def67669b`。[官方发行版](https://github.com/lightvector/KataGo/releases/tag/v1.16.5) · [上游源码及第三方许可](https://github.com/lightvector/KataGo/tree/v1.16.5/cpp/external) · [KataGo 许可](LICENSE-KataGo.txt)

`katago-bs50.exe` 是同版官方 `katago-v1.16.5-eigen-windows-x64+bs50.zip` 中的程序，支持最大 50×50 棋盘。应用用它分析 24 路棋局，旧九路棋局继续使用原引擎。bs50 上游包 SHA-256 为 `9b1ef8a6ede8db134b256621b922db581b8a6e6db30b77abca58f5cc6609d342`。[官方大棋盘发行包](https://github.com/lightvector/KataGo/releases/download/v1.16.5/katago-v1.16.5-eigen-windows-x64%2Bbs50.zip)

`model.bin.gz` 是 g170 扩展训练的十层网络 `g170e-b10c128-s1141046784-d204142634.bin.gz`。文件 SHA-256 为 `1a8e05a4ea3fca20dab79410cbb566c760767fcdd2fa0b701cfe259a84cc8b04`。模型由原作者以 CC0 发布。[原始模型](https://katagoarchive.org/g170/neuralnets/g170e-b10c128-s1141046784-d204142634.bin.gz) · [模型许可](LICENSE-network.txt)

两种尺寸都使用黑方视角、本地 CPU 搜索、完整棋谱、Chinese-OGS 数子、全局同形禁入和白贴 7.5 点。24 路搜索 96 次，九路搜索 128 次。访问不足 16 次或仅经策略网络选出的候选点会实际落子补搜，24 路补搜 32 次，九路补搜 64 次。十层网络训练时使用的棋盘最大为 19 路，24 路胜率属于外推估算。[分析接口与大棋盘适用说明](https://github.com/lightvector/KataGo/blob/v1.16.5/docs/Analysis_Engine.md)

终局时单独启动同一引擎的 GTP 接口，按原顺序重放黑白棋谱，以 `final_status_list dead` 估计盘上死子后退出。[GTP 实现](https://github.com/lightvector/KataGo/blob/v1.16.5/cpp/command/gtp.cpp)
