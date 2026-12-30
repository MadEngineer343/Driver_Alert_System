import type { ViewProps } from 'react-native';
import { codegenNativeComponent } from 'react-native';

export interface NativeProps extends ViewProps {
  alert?: boolean;
}

export default codegenNativeComponent<NativeProps>('FacePreview');
