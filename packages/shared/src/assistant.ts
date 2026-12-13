/** Only whole commands can supersede an approval. Other text stays consultative. */
export function routeInput(text: string) {
  const s = text.replace(/\s/g, '').replace(/[。？！?!]+$/, '');
  if (/^(怎么|如何|在哪|在哪里)(上传|补传)(发票|凭证|材料)$/.test(s)) return 'upload';
  if (/^(怎么|如何)(提交|申请)报销$/.test(s)) return 'help';
  if (/^(我的|当前|本次)?(行程|差旅)?预算(还剩多少|剩多少|余额|是多少)?$|^查(看)?预算$|^目前行程有哪些已预订费用和预算$/.test(s)) return 'budget';
  if (/^(查|查看|我的|当前)?项目(月度|预算池)?(余额|还剩多少)(是多少)?$/.test(s)) return 'pool';
  if (/^(查|查看|我的|当前)?(行程|差旅)(详情|信息|安排)?$/.test(s)) return 'trip';
  if (/^(查|查看|我的|当前)?(报销|审批|申请|变更)(单)?(进度|状态|到哪了|通过了吗|进展)$/.test(s)) return s.includes('报销') ? 'claim' : 'approval';
  if (/^(?:会议)?(?:延期|推迟|延后)[一二两三四五六七八九十\d]+天(?:[，,]?(?:保留原机票|重新试算|帮我试算方案))?$|^会议改到\d{4}-\d{2}-\d{2}(?:，帮我试算方案)?$/.test(s)) return 'change';
  if (/预算.{0,5}\d|最多.{0,4}\d|控制在\d|最低费用|最便宜|保留原酒店|最晚.{0,5}(?:到|点)|方案[AB]能省/.test(s)) return 'decision';
  if (/住宿|酒店/.test(s) && /\d+(?:\.\d+)?元|[¥￥]\d+|住几晚|超标怎么办/.test(s) && !/延期|改签|航班|改到/.test(s)) return 'stay';
  if (/制度|差标|住宿标准|限额|报销规定/.test(s)) return 'policy';
  if (/凭证|发票|补件/.test(s)) return 'receipt';
  return 'agent';
}

export function stayLabel(status: string) {
  switch (status) {
    case 'within_limit': return '额度内';
    case 'exceeds_limit': return '超出额度';
    case 'conflicted': return '需核对条款';
    case 'needs_information': return '待补信息';
    default: return '暂无法判断';
  }
}
