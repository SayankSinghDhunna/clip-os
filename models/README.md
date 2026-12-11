# models/

`face_detection_yunet_2023mar.onnx`: the YuNet face detector from the OpenCV Model Zoo
(https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet), MIT licence,
Copyright (c) 2022 Shiqi Yu. Used by `engine/facex_yunet.py` to keep the speaker's face centred when
a 16:9 video is cropped to a vertical reel.
