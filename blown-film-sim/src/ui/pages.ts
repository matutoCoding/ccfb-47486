// 页面注册接口
export interface Page {
  id: string;
  render: (container: HTMLElement) => void;
}
