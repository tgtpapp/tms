// Giới hạn số việc chạy song song (ví dụ số lần gọi AI đồng thời). Việc vượt giới hạn xếp hàng chờ, không bị bỏ.
export function limiter(max: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return <T>(fn: () => Promise<T>): Promise<T> => {
    const go = async (): Promise<T> => {
      try {
        return await fn();
      } finally {
        // nhường chỗ cho việc đang chờ đầu tiên (chỗ được chuyển thẳng, không giảm rồi tăng lại)
        const next = waiting.shift();
        if (next) next();
        else running--;
      }
    };
    if (running < max) {
      running++;
      return go();
    }
    return new Promise<void>((resolve) => waiting.push(resolve)).then(go);
  };
}
