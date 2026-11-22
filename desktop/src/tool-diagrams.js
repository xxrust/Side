import {svg,text,rect,line,circle,arrow,ink,points} from './svg-kit.js';
// These are educational diagrams, deliberately separate from the current-image evidence.
const badge=(x,y,label,color=ink.green)=>rect(x,y,240,29,ink.card,color,5)+text(x+12,y+20,label,13,color);
const panel=(i,title,content,caption)=>{const x=20+i*315;return rect(x,40,290,238)+text(x+14,65,title,16,ink.green)+`<g transform="translate(${x+15},83)">${content}</g>`+text(x+14,261,caption,12,ink.muted)};
const grid=(values,{x=0,y=0,size=23,colours=false,dots=false}={})=>values.map((row,gy)=>row.map((v,gx)=>{const color=colours?['#20313b','#91edbd','#78bddd','#f4b362'][v]:v?'#e8f3e9':'#213441';return rect(x+gx*size,y+gy*size,size-2,size-2,color,'#456471',1)+(dots&&v?circle(x+gx*size+size/2,y+gy*size+size/2,3,ink.orange):'')}).join('')).join('');
const object=(x=30,y=10,w=180,h=110)=>rect(x,y,w,h,'#b9ced1',ink.text,2)+rect(x+w*.23,y+h*.25,w*.43,h*.4,ink.bg,ink.line,0);
const polygon=[{x:25,y:25},{x:225,y:25},{x:225,y:60},{x:135,y:60},{x:135,y:109},{x:225,y:109},{x:225,y:145},{x:25,y:145}];
const poly=(ps,fill,stroke=ink.green,extra='')=>`<polygon points="${points(ps)}" fill="${fill}" stroke="${stroke}" stroke-width="2" ${extra}/>`;
const axes=(labels)=>line(10,110,245,110,ink.muted)+labels.map(([x,s])=>line(x,105,x,115)+text(x,135,s,12,ink.muted,'text-anchor="middle"')).join('');
const pattern=(x,y,w=64,h=50)=>rect(x,y,w,h,'#b9ced1',ink.muted,1)+rect(x+w*.23,y+h*.27,w*.45,h*.42,ink.bg,ink.bg,1);
const slots=content=>content.map(([title,body,caption],i)=>panel(i,title,body,caption)).join('')+arrow(311,160,333,160)+arrow(626,160,648,160);
const titles={original:'原图输入',gray:'灰阶与采样',binary:'阈值分割',components:'连通区',hull:'凸包',template:'参考模板',locate:'模板定位',edges:'找线',measure:'几何量测',decide:'规则判定'};
function overview(id){switch(id){
 case 'original':return [
 ['① 导入原图',object()+text(45,145,'像素内容保持原样',15),'图片与成像配置分开保存'],
 ['② 绑定这一份输入',rect(12,15,225,57)+text(27,49,'宽 × 高 · SHA-256',19)+arrow(125,80,125,109)+text(25,140,'指纹不同 → 不是同一像素输入',13),'指纹追溯文件，无法辨识工件'],
 ['③ 显示与计算',grid([[0,1,0],[1,1,1],[0,1,0]],{x:15,size:38})+arrow(139,56,163,56)+text(170,50,'缩放',16)+text(170,80,'只改显示',13),'放大能看像素，不生成新细节']];
 case 'gray':return [
 ['① 三个色彩通道',rect(10,12,62,100,'#bd4242')+rect(82,12,62,100,'#40965a')+rect(154,12,62,100,'#3f6ab3')+text(25,139,'R',18)+text(98,139,'G',18)+text(170,139,'B',18),'彩色差异会被压缩成亮度差'],
 ['② 合成亮度，再取点',text(4,25,'Y = .299R + .587G + .114B',16)+grid([[0,0,0,1,1,1],[0,0,0,1,1,1],[0,0,1,1,1,1],[0,0,1,1,1,1]],{x:10,y:45,size:28})+[0,2,4].flatMap(x=>[0,2].map(y=>circle(23+x*28,58+y*28,5,ink.orange))).join(''),'示例 s=2，橙点才真正被读取'],
 ['③ 输出灰阶网格',grid([[0,0,1],[0,1,1]],{x:55,y:25,size:47})+text(12,146,'没取到的位置不会被平均补回',13),'大间隔更快，也可能漏掉细线']];
 case 'binary':return [
 ['① 看亮度分布',Array.from({length:20},(_,i)=>{const h=Math.round(80*Math.exp(-(((i-4)/2)**2))+105*Math.exp(-(((i-15)/3)**2)));return rect(10+i*11,135-h,8,h,ink.blue,ink.blue,0)}).join('')+line(5,138,240,138)+text(15,158,'暗',13)+text(210,158,'亮',13),'直方图回答：各亮度有多少格'],
 ['② 找最能分开两组的 T',`<path d="M 10 137 Q 80 0 125 22 Q 185 25 240 137" fill="none" stroke="${ink.orange}" stroke-width="3"/>`+line(125,14,125,140,ink.green,2)+text(136,48,'最大值',16,ink.green)+text(45,161,'同样最大 → 取最早 T',14),'曲线最大值是数学目标，非正确率'],
 ['③ 阈值比较 → 黑／白',text(10,28,'亮前景示例：T = 100',17)+text(15,73,'40 ≤ 100',18)+rect(175,49,44,31,ink.bg)+text(15,122,'160 > 100',18)+rect(175,99,44,31,'#fff')+text(15,158,'暗前景则反过来',14),'白色只代表符合条件，尚非工件']];
 case 'components':return [
 ['① 二值图中的白格',grid([[1,1,0,0,0,0],[1,1,0,1,1,0],[0,0,1,1,1,0],[0,0,0,0,0,1]],{x:30,y:13,size:31}),'上下左右相接才视为同区块'],
 ['② 分配不同区块标签',grid([[1,1,0,0,0,0],[1,1,0,2,2,0],[0,0,2,2,2,0],[0,0,0,0,0,3]],{x:30,y:13,size:31,colours:true}),'斜角相接不把绿区和蓝区合并'],
 ['③ 筛选，再按面积排序',badge(3,5,'占比 · 图边 · 跨度 → 通过')+badge(3,50,'太小／跨图边 → 拒绝',ink.red)+text(10,110,'通过者：大 → 小 → 前 8 个',16)+text(10,148,'大小不是「像工件」的分数',14,ink.orange),'回到「依据」可核对本图每项数值']];
 case 'hull':return [
 ['① 连通区有凹口',poly(polygon,ink.green)+text(148,92,'凹口',14,ink.orange),'绿色为原有区域'],
 ['② 像拉紧一圈橡皮筋',poly(polygon,'none',ink.muted)+poly([{x:25,y:25},{x:225,y:25},{x:225,y:145},{x:25,y:145}],'none',ink.orange)+[{x:25,y:25},{x:225,y:25},{x:225,y:145},{x:25,y:145}].map(p=>circle(p.x,p.y,5)).join(''),'只保留最外侧支撑顶点'],
 ['③ 凹口被包进范围',rect(25,25,200,120,ink.orange,ink.orange,0)+poly(polygon,ink.green)+text(146,93,'新增',14,ink.bg),'橙色可能是缺口／孔洞，不能当原轮廓']];
 case 'template':return [
 ['① 已确认的对象范围',object(30,22,180,105)+rect(30,22,180,105,'none',ink.green,0),'圈选只指定搜寻意图'],
 ['② 包围盒再外扩',object(40,35,160,89)+rect(15,10,210,139,'none',ink.orange,0)+text(52,171,'背景也被撷取进来',14,ink.orange),'外扩至少 6 px 或短边 12%'],
 ['③ 取 22 × 22 灰阶点',Array.from({length:22},(_,y)=>Array.from({length:22},(_,x)=>circle(58+x*6,8+y*6,1.6,(x>6&&x<14&&y>5&&y<14)?ink.muted:ink.green)).join('')).join('')+text(67,158,'共 484 点',16),'稀疏模板，不是逐像素外观全检']];
 case 'locate':return [
 ['① 模板与待测图片',pattern(2,28,73,59)+arrow(83,57,113,57)+rect(128,5,115,135)+pattern(153,52,60,49),'目前要求同解析度、只搜寻平移'],
 ['② 搜寻多个位置峰',`<path d="M 5 143 L 45 141 L 66 83 L 86 139 L 132 139 L 163 21 L 191 140 L 240 142" fill="none" stroke="${ink.blue}" stroke-width="3"/>`+circle(163,21,5)+text(165,13,'最佳',13,ink.green)+text(45,74,'次佳',13,ink.orange),'粗搜寻后精修最多 5 个分离位置'],
 ['③ 三道门一起通过',badge(5,5,'相关性 ZNCC ≥ 门槛')+badge(5,52,'亮度差 MAE ≤ 门槛')+badge(5,99,'最佳 − 次佳 ≥ 峰差门槛'),'分数高仍可能定位错，需验证图集']];
 case 'edges':return [
 ['① 在意图附近搜寻',rect(10,47,235,65,'#203e47',ink.orange,0)+line(10,79,245,79,ink.orange,1,'stroke-dasharray="5 4"')+line(14,54,240,54,ink.muted,3)+line(14,88,240,86,ink.green,3)+line(14,107,240,107,ink.muted,3),'橙带限定搜寻，不在全背景任意找'],
 ['② 检查支持与拟合',line(10,72,240,76,ink.green,2)+[13,32,49,75,98,119,143,180,207,230].map((x,i)=>circle(x,74+[1,-2,2,0,-1,2,0,-1,1,0][i]*3,3,ink.blue)+line(x,74,x,74+[1,-2,2,0,-1,2,0,-1,1,0][i]*3,ink.orange)).join('')+text(16,131,'有多少支持点？是否连续？',14)+text(16,158,'偏离直线多远（RMS）？',14),'低残差只是其中一个条件'],
 ['③ 通过后再比较位置',badge(5,4,'覆盖／连续性／残差均通过')+text(10,83,'离意图更近 → 优先候选',16)+text(10,125,'多条太接近 → UNKNOWN',15,ink.orange),'可人工点选，选择会记入新方案']];
 case 'measure':return [
 ['① 取得四条合格边',line(20,25,230,32,ink.green)+line(23,138,234,145,ink.green)+line(34,8,38,157,ink.blue)+line(217,12,221,160,ink.blue),'任一侧失败，尺寸仍是 UNKNOWN'],
 ['② 相交得到四角',poly([{x:34,y:25},{x:217,y:32},{x:221,y:145},{x:38,y:138}],'none')+[[34,25],[217,32],[221,145],[38,138]].map(([x,y])=>circle(x,y,5,ink.orange)).join('')+text(100,91,'4 交点',18),'检查近矩形假设与退化交点'],
 ['③ 边长与标定换算',text(5,30,'宽 = (上边长 + 下边长) / 2',16)+text(5,76,'高 = (左边长 + 右边长) / 2',16)+arrow(119,92,119,115)+text(18,148,'px → 有效实测标定 → mm',16,ink.green),'角点可靠性与标定都影响尺寸']];
 case 'decide':return [
 ['① 有效量测 + 人定规格',text(10,30,'量测示例：10.02 mm',20)+text(10,79,'规格示例：9.90–10.10 mm',16)+text(10,132,'规格由人确认，不能猜',16,ink.orange),'示例数字不是目前项目的正式公差'],
 ['② 比较是否落在范围内',rect(60,47,140,42,'#2c6650',ink.green,0)+axes([[60,'下限'],[200,'上限']])+circle(134,69,6)+line(134,75,134,106,ink.green)+text(82,27,'含两端边界',15,ink.green),'值与单位都有效才进入比较'],
 ['③ 结果有三种',badge(5,3,'OK：有效且在范围内')+badge(5,49,'NG：有效但超出范围',ink.red)+badge(5,95,'UNKNOWN：证据不足',ink.orange),'UNKNOWN 不应被当成 NG 或 OK']];
 default:return [];
}}
function parameters(id){switch(id){
 case 'original':return [['只读输入',object()+text(27,150,'尺寸 / 指纹 / 原图坐标',16),'这些读值不是算法旋钮'],['人提供的成像资料',text(8,32,'像元尺寸 × Binning',20)+line(10,48,235,48)+text(77,77,'镜头倍率',20)+arrow(125,93,125,121)+text(12,151,'理论比例 ≠ 实测标定',16,ink.orange),'第一步保存并确认成像配置'],['显示倍率',grid([[1,0],[0,1]],{x:65,y:10,size:55})+text(40,150,'画布放大：原图仍相同',15),'更改显示不改变物理尺寸']];
 case 'gray':return [['固定转换约定',text(10,40,'R × .299',22,'#ed8e8e')+text(10,85,'G × .587',22,ink.green)+text(10,130,'B × .114',22,ink.blue),'权重不是从本图学得'],['自动速度策略',text(5,28,'s = ceil(最长边 / 400)',19)+text(5,76,'至少为 1',20)+arrow(120,92,120,120)+text(10,151,'400 = 工程默认',18,ink.orange),'没有自动证明它是最佳采样间隔'],['可手动试调',text(10,37,'s = 1',22,ink.green)+text(116,37,'s = 4',22,ink.orange)+grid([[1,1,1,1],[1,1,1,1],[1,1,1,1]],{x:10,y:58,size:23})+grid([[1,0,0,0],[0,0,0,0],[0,0,0,0]],{x:129,y:58,size:23}),'回到本图依据比较被漏掉的细节']];
 case 'binary':return [['自动由曲线求出',overview('binary')[1][1],'本图重新计算，不是固定 64'],['手动覆盖',text(10,35,'直接改 T 或点曲线',19)+rect(35,58,165,48)+text(67,89,'T = 100',24,ink.green)+text(12,147,'切为手动，可恢复 Otsu',16),'本图立即重算，尚未自动采用范围'],['极性控制白色条件',text(8,35,'亮前景：Y > T → 白',18)+text(8,81,'暗前景：Y ≤ T → 白',18)+text(8,133,'白格数 = 遮罩实算输出',15,ink.orange),'条件由极性推导，格数是只读']];
 case 'components':return [['固定四邻接',grid([[0,1,0],[1,1,1],[0,1,0]],{x:65,y:10,size:40})+text(15,155,'斜角未列入相邻',16),'不是自动比较四邻接与八邻接后选出'],['固定工程筛选',text(7,29,'0.3% ≤ 占比 ≤ 90%',19)+text(7,76,'接触图边 < 3 侧',19)+text(7,123,'两轴跨度均 ≥ 5 格',19),'本图依据会逐项画出通过与拒绝'],['固定显示上限',text(13,36,'通过者依面积排序',19)+text(28,95,'1  2  3  …  8',28,ink.green)+text(13,147,'第 9 名仍可能是真工件',15,ink.orange),'前 8 是清单限制，非算法置信度']];
 case 'hull':return [['没有独立阈值',poly(polygon,'none')+text(144,91,'已选边界',13),'选定点集后，几何结果由坐标决定'],['以转向判断顶点',circle(18,128,5)+circle(115,73,5,ink.orange)+circle(232,22,5)+line(18,128,115,73,ink.muted,2)+line(115,73,232,22,ink.muted,2)+text(3,163,'共线／转向不符 → 退回中点',14),'本图可重播真实坐标及叉积'],['可改的是上游',badge(7,3,'换连通区')+badge(7,49,'改阈值／采样间隔')+badge(7,95,'人工修正圈选',ink.orange),'不能直接改顶点数或新增格数']];
 case 'template':return [['圈选由人确认',object()+rect(30,10,180,110,'none',ink.green,0),'工件身分不是由模板尺寸决定'],['固定外扩规则',object(47,41,146,75)+rect(20,14,200,128,'none',ink.orange,0)+text(16,165,'max(6 px, 短边 × 12%)',16),'背景也会成为定位依据的一部分'],['固定采样规格',overview('template')[2][1],'22 × 22 是工程默认，不是最佳解证明']];
 case 'locate':return [['本版默认门槛',badge(7,3,'ZNCC ≥ 0.90')+badge(7,49,'MAE ≤ 24 灰阶')+badge(7,95,'峰差 ≥ 0.035'),'目前方案高级参数可覆盖'],['三者是 AND',text(8,39,'相关通过',17)+text(8,81,'误差未过',17,ink.red)+text(8,123,'峰差通过',17)+arrow(142,80,180,80,ink.orange)+text(182,88,'拒绝',19,ink.orange),'一个漂亮分数不能替代全部条件'],['用图集验证适用范围',line(15,143,243,143)+[25,49,85,140,165,214].map((x,i)=>circle(x,120-i*12,5,i<2?ink.red:ink.green)).join('')+text(5,23,'正确 / 错误样本分数分布',16)+text(8,163,'需要人工真值，不能当通用保证',13),'默认值未由目前图片集自动校准']];
 case 'edges':return [['搜寻与方向',text(5,32,'灰阶差默认 18',20)+text(5,78,'方向偏差默认 15°',19)+text(5,129,'搜寻半宽：7%，限 12–45 px',15),'高级参数可调，以方案实际值为准'],['完整比较切向平均',text(8,37,'1 → 5 → 9 → 15 px',24,ink.green)+rect(8,65,225,12,ink.blue)+rect(8,96,225,34,'#346574')+text(8,155,'八组全算，通过后仍比较线位',15),'优先少平均；不宣称精度最佳'],['固定品质门槛',badge(7,3,'覆盖 ≥ 65%')+badge(7,49,'RMS ≤ 1.5 px')+badge(7,95,'连续性 ≥ 55%'),'另需局部支持、缺口与意图距离条件']];
 case 'measure':return [['先过几何约束',line(20,20,225,29,ink.green,3)+line(20,125,225,134,ink.green,3)+text(20,77,'对边方向差 ≤ 3°',17)+text(20,163,'正交误差 ≤ 5°',17),'固定近矩形模型，不适用任意轮廓'],['px 转 mm 的来源',text(14,33,'像素长度',22)+text(98,75,'×',24,ink.green)+text(14,118,'已确认双轴实测比例',18)+text(9,161,'理论像元／倍率不冒充实测',14,ink.orange),'比例与当前成像配置必须相容'],['哪些能改',badge(7,3,'可修改：上游 ROI / 找线')+badge(7,49,'可重做：实测标定')+badge(7,95,'只读：四角、宽、高',ink.blue),'修改后需重算与重新验证']];
 case 'decide':return [['上下限由人提供',text(16,35,'规格文件 / 工程要求',20)+arrow(125,52,125,90)+text(16,126,'人确认单位与上下限',19,ink.green),'算法不能自行猜正式公差'],['量测与规格单位一致',text(8,40,'10.02 mm ↔ 9.90–10.10 mm',17,ink.green)+text(8,104,'320 px ↔ 10 mm',19,ink.red)+text(8,151,'不可混用单位直接比较',16),'无有效标定时，毫米结果为 UNKNOWN'],['验证真值另存',badge(7,3,'人工答案：你预先知道的结果')+badge(7,49,'算法结果：本次计算输出',ink.blue)+badge(7,95,'比较两者：漏检／误拒',ink.orange),'不能让 Agent 自己生验收答案']];
 default:return overview(id);
}}
function limits(id){switch(id){
 case 'original':return [['指纹相同',object(),'表示像素输入相同'],['画面可能有多个对象',pattern(8,20,90,72)+pattern(140,65,90,72),'指纹不提供工件语义'],['需要人工确认',rect(5,9,110,97,'none',ink.green)+text(9,147,'圈选并确认要检查哪个对象',14),'这是人与 Agent 协作的输入']];
 case 'gray':return [['细线刚好在取样点之间',grid([[0,0,1,0,0,0],[0,0,1,0,0,0],[0,0,1,0,0,0],[0,0,1,0,0,0]],{x:30,y:20,size:31})+[0,3].flatMap(x=>[0,3].map(y=>circle(44+x*31,34+y*31,5,ink.orange))).join(''),'白细线存在，但橙色取样点没读到'],['输出竟然全暗',grid([[0,0],[0,0]],{x:65,y:25,size:52})+text(13,154,'失败：采样点之外细节遗失',14,ink.red),'大间隔不能保证保留缺陷'],['怎么核对与修正',badge(7,3,'看本图逐像素局部')+badge(7,49,'缩小采样间隔，再比较')+badge(7,95,'必要时改用彩色特征',ink.orange),'减少间隔后仍需图集验证']];
 case 'binary':return [['光照不均',Array.from({length:9},(_,i)=>rect(15+i*24,20,24,115,`rgb(${35+i*22},${35+i*22},${35+i*22})`,'none',0)).join('')+object(70,47,100,59),'同一对象可能一边暗、一边亮'],['一个阈值切错边界',grid([[0,0,0,1,1,1],[0,0,1,1,1,1],[0,0,1,1,1,1],[0,0,0,1,1,1]],{x:30,y:12,size:31}),'曲线最大仍不等于正确分割'],['看遮罩，而非只看 T',badge(7,3,'前景漏掉了吗？',ink.orange)+badge(7,49,'背景混入了吗？',ink.orange)+badge(7,95,'不同图片仍成立吗？',ink.orange),'分布交叠时需换照明或换方法']];
 case 'components':return [['斜角接触',grid([[1,0],[0,1]],{x:63,y:15,size:57})+text(45,157,'四邻接：两个区块',16),'人看似相接，算法仍视为分开'],['背景也能通过',rect(20,20,210,104,ink.blue)+pattern(85,47,68,47)+text(20,157,'大而连通 ≠ 就是工件',16,ink.orange),'符合面积与跨度只代表通过工程筛选'],['核对本图，再确认',badge(7,3,'比较被拒与通过的区块')+badge(7,49,'必要时改阈值／改极性')+badge(7,95,'人工确认工件身分',ink.orange),'不能从面积排序推导语义正确率']];
 case 'hull':return [['缺口本来存在',poly(polygon,ink.green)+text(146,92,'缺口',15,ink.red),'原始缺陷在像素上仍存在'],['凸包把它包住',rect(25,25,200,120,ink.orange,ink.orange,0)+poly(polygon,ink.green)+text(146,92,'被填入',13,ink.bg),'不代表缺口合格或已消失'],['凸包只作搜寻范围',badge(7,3,'原区块与新增范围分色')+badge(7,49,'精密轮廓需其他方法',ink.orange)+badge(7,95,'不能拿凸包做凹口缺陷判定',ink.red),'几何可正确，语义仍可能不适用']];
 case 'template':return [['稀疏点间有缺陷',object()+line(85,10,85,119,ink.red,5)+[40,65,110,140,170,199].map(x=>circle(x,35,4)).join(''),'红细痕没有落到绿色取样点'],['模板可能完全没变',text(15,43,'484 个取样值仍相同',20)+text(15,101,'匹配分数仍可很高',19,ink.orange),'定位模板不会证明表面没有缺陷'],['任务要分开',badge(7,3,'定位：找到对象在哪里')+badge(7,49,'量测：检查几何尺寸',ink.blue)+badge(7,95,'外观：需额外像素检查',ink.orange),'不能把定位通过当作外观全检']];
 case 'locate':return [['两个相似目标',pattern(8,22,90,75)+pattern(145,68,90,75),'两处可能都产生高分'],['最高分不一定可靠',`<path d="M 8 143 L 46 140 L 73 28 L 102 141 L 154 140 L 181 31 L 216 142 L 245 143" fill="none" stroke="${ink.orange}" stroke-width="3"/>`+text(56,20,'.97',15)+text(166,23,'.96',15),'示例峰差太小 → 拒绝唯一定位'],['本版未单独检出这些变化',text(7,36,'旋转 / 缩放 / 遮挡',20,ink.orange)+text(7,89,'也可能碰巧通过门槛',17)+text(7,139,'请用独立图片与人工复核',16),'没有第二候选也不是唯一性证明']];
 case 'edges':return [['背景线也很直',line(10,42,243,42,ink.red,4)+line(10,100,243,102,ink.green,3)+text(30,30,'背景',15,ink.red)+text(30,134,'工件边',15,ink.green),'背景线的残差甚至可能更低'],['几何合格 ≠ 意图正确',badge(7,3,'覆盖通过')+badge(7,49,'残差通过')+badge(7,95,'却选到背景',ink.red),'必须同时核对位置与真实图像'],['用 ROI 与人选消歧义',rect(5,77,240,50,'none',ink.orange,0)+line(10,42,243,42,ink.red,4)+line(10,100,243,102,ink.green,3)+text(17,157,'缩小搜寻带 / 点选真正候选',14),'选择记录后仍需重新跑图集']];
 case 'measure':return [['四边看似合理',overview('measure')[1][1],'几何相交本身可能完全正确'],['但模型假设不成立',poly([{x:30,y:35},{x:225,y:16},{x:195,y:147},{x:60,y:129}],'none',ink.orange)+text(36,167,'透视 / 非平面 / 畸变',16,ink.orange),'低拟合残差不是尺寸误差上界'],['校准与场景一起核对',badge(7,3,'近矩形、平面、成像稳定')+badge(7,49,'有效实测标定')+badge(7,95,'跨样本与标准件验证',ink.orange),'只在验证过的条件内使用结果']];
 case 'decide':return [['可靠找到目标',pattern(60,20,130,103)+text(19,154,'可给出「找到」的证据',15,ink.green),'可靠定位是存在的正向证据'],['没找到不等于缺失',rect(18,16,215,116)+text(46,84,'未可靠定位',22,ink.orange)+text(12,158,'可能因照明 / 遮挡 / 位置变化',13),'目前不能直接把未找到判为缺失 NG'],['保留 UNKNOWN',badge(7,3,'证据不足 → UNKNOWN',ink.orange)+badge(7,49,'人工答案与算法结果分开')+badge(7,95,'补证据，再验证与发布',ink.blue),'不强迫每张图都输出 OK 或 NG']];
 default:return overview(id);
}}
export function toolDiagram(id,tab='overview'){const data=(tab==='parameters'?parameters:tab==='limits'?limits:overview)(id);return svg(text(21,24,'教学示意 · '+titles[id]+' · '+(tab==='parameters'?'参数从哪里来':tab==='limits'?'何时不能相信结果':'输入 → 方法 → 输出'),14,ink.muted)+slots(data),{width:960,height:292,label:titles[id]+'工具图解（教学示意，非目前图片实算）'});}
