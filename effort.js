export const strengths={auto:'自动',medium:'中',high:'高',xhigh:'超高',max:'最高'};
const sources={composer:'手选',agent:'工作位',auto:'自动'};

// Old turns only stored the resolved level. Never infer their source from today's settings.
export function effortLabel({effort,effortSource}){
  if(!effort)return '';
  const source=sources[effortSource];
  return (strengths[effort]??effort)+'推理'+(source?'（'+source+'）':'');
}
