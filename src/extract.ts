import { EvidenceStore } from './store.ts';

type Extractor = (source: string) => Promise<unknown>;

// 离线模式：用户一次提供一条事实，用原话创建候选。真实语义提取留给阶段 2。
export const mockExtract: Extractor = async source => ({ fact: source, excerpt: source });

export async function extractMessage(store: EvidenceStore, id: number, extract: Extractor = mockExtract, timeoutMs = 3000) {
  const {source} = store.message(id);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('提取超时')), timeoutMs);
    });
    const output = await Promise.race([extract(source), timeout]);
    return store.propose(id, output);
  } finally {
    clearTimeout(timer);
  }
}
