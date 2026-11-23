# 自定义下拉菜单验证

将页面原 NativeSelect 全部替换为 shadcn/ui Select（Base UI），删除不再使用的 native-select.tsx。ChoiceSelect 统一绑定字段名、选项和非受控表单重置；底层 Select 提供弹出菜单、选中标记与键盘导航。

已验证：

- 岗位状态筛选可选择「面试」并切回空值对应的「全部」。
- 使用键盘方向键与 Enter 选择，Escape 关闭后焦点回到触发按钮。
- 简历版本表单未选择时必填校验失败；选择后 FormData 包含原 document_id，模拟提交收到正确字段。
- 提交成功后，按钮显示和隐藏字段一起重置为空；必填校验恢复。取消 reset 事件时保留选择。
- 390px 视口文档宽度为390px，长文件名在菜单内换行，菜单宽度约323px。
- `pnpm --dir web build` 及 Vitest 6个文件、15项测试通过。

浏览器写入使用模拟 API 响应，未更改真实业务数据。后端未修改、未重新执行后端测试；未验证 Safari。
