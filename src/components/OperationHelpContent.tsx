import { OPERATION_HELP_SECTIONS } from '../content/operationHelp.ts';

/** 可复用的核心操作说明内容（战斗帮助弹窗 / 主菜单说明卡片）。 */
export function OperationHelpContent() {
  return (
    <div className="operation-help" data-testid="operation-help">
      {OPERATION_HELP_SECTIONS.map((section) => (
        <section key={section.id} className="operation-help-section">
          <h3>{section.title}</h3>
          <ul>
            {section.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
