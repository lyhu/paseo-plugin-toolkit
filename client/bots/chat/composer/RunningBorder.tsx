import { useEffect, useRef } from "react";
import { Animated, Easing, Platform } from "react-native";
import {
  mountRunningBorderStyle,
  RUNNING_BORDER_COLORS,
  RUNNING_BORDER_DATASET,
  RUNNING_BORDER_PERIOD_MS,
  RUNNING_BORDER_WIDTH,
} from "../../../ui/running-border";

const web = Platform.OS === "web";
// react-native-web 把 dataSet 输出为 data-* 属性；RN 类型未声明该属性，故以展开对象传入。
const WEB_CARD_PROPS = { dataSet: RUNNING_BORDER_DATASET } as object;
const NO_PROPS = {};

/**
 * 输入卡片在任务运行中的彩色流动边框。
 *
 * - Web：返回给卡片 View 的属性，由共享样式画出彩色流动的渐变光环和外发光。
 * - 原生：插件没有渐变 / 遮罩组件，改为叠加 {@link RunningBorder}，在色板间平滑循环变色。
 */
export function useRunningBorderProps(running: boolean): object {
  useEffect(() => {
    if (!web || !running) return;
    return mountRunningBorderStyle();
  }, [running]);
  return web && running ? WEB_CARD_PROPS : NO_PROPS;
}

/**
 * 原生端的运行中光环：绝对定位、`pointerEvents="none"`，不参与布局也不拦截点击；
 * Web 端返回 null（由 {@link useRunningBorderProps} 负责）。`radius` 与卡片外圆角一致。
 */
export function RunningBorder({ radius }: { radius: number }) {
  if (web) return null;
  return <NativeRunningBorder radius={radius} />;
}

function NativeRunningBorder({ radius }: { radius: number }) {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: RUNNING_BORDER_PERIOD_MS,
        easing: Easing.linear,
        // 颜色插值不支持原生驱动。
        useNativeDriver: false,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [progress]);
  const steps = RUNNING_BORDER_COLORS.length - 1;
  const borderColor = progress.interpolate({
    inputRange: RUNNING_BORDER_COLORS.map((_, index) => index / steps),
    outputRange: [...RUNNING_BORDER_COLORS],
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        // 卡片自带 1px 边框；绝对定位以内边距盒为基准，向外扩 1px 正好对齐边框外沿。
        position: "absolute",
        top: -1,
        right: -1,
        bottom: -1,
        left: -1,
        borderRadius: radius,
        borderWidth: RUNNING_BORDER_WIDTH,
        borderColor,
      }}
    />
  );
}
