namespace TacticsDnd.UI;

/// <summary>
/// 集中布局尺寸常量（对应原 src/styles/screens.css 的分区尺寸）。
/// 布局骨架位于 godot/scenes/*.tscn；修改布局时先改场景节点，再按需调整本表。
/// </summary>
public static class LayoutSpec
{
    // 主菜单
    public const int MenuMarginX = 20;
    public const int MenuMarginY = 16;
    public const int MenuPadTop = 28;
    public const int MenuPadBottom = 32;
    public const int MenuPadSideMin = 18;
    public const int MenuPadSideMax = 56;
    public const int MenuMaxShellWidth = 1240;
    public const int MenuNavWidth = 190;
    public const int MenuNavItemHeight = 42;
    public const int MenuHeroGap = 18;
    public const int MenuCrestSize = 76;
    public const int MenuBodyGap = 18;
    public const int MenuContentPadding = 14;
    public const int MenuGridGap = 14;
    public const int MenuCampaignListMaxHeight = 460;

    // 战斗
    public const int BattleTopbarHeight = 54;
    public const int BattleMargin = 12;
    public const int BattleRightWidth = 372;
    public const int BattleLeftWidth = 236;
    public const int BattleColumnGap = 12;
    public const int BattleRightGap = 10;
    public const int BattleActionCardMinHeight = 190;
    public const int BattleLogDrawerMaxHeight = 280;
    public const float BattleLogDrawerRatio = 0.38f;
    public const int LayerSelectorInset = 8;

    // 棋盘
    public const float BoardCell = 48f;
    public const float BoardMargin = 18f;
    public const float BoardMinZoom = 0.5f;
    public const float BoardMaxZoom = 3f;
    public const float BoardDragThreshold = 5f;
    public const float BoardZoomSensitivity = 0.0015f;

    // 结算
    public const int ResultMarginX = 28;
    public const int ResultMarginTop = 22;
    public const int ResultMarginBottom = 24;
    public const int ResultColumnGap = 14;
}
