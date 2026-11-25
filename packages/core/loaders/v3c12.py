import glob
import os

from .semantic_scenes import SemanticScenesLoader
from .v3c_profile import V3CProfile


class V3C12Loader(V3CProfile, SemanticScenesLoader):
    """V3C1+2: scene CSVs and keyframes share one folder per video."""

    def __init__(
        self,
        name,
        data_server_url,
        v3c_root_folder,
        video_root_folder=None,
        extraction=None,
        debug=False,
        video_qualities=None,
        image_qualities=None,
    ):
        super().__init__(
            name=name,
            data_server_url=data_server_url,
            scenes_root_folder=v3c_root_folder,
            frames_root_folder=v3c_root_folder,
            video_root_folder=video_root_folder,
            extraction=extraction,
            debug=debug,
            video_qualities=video_qualities,
            image_qualities=image_qualities,
        )

    def _get_scene_files(self):
        pattern = os.path.join(self.scenes_root_folder, "**", "*-scenes.csv")
        return glob.glob(pattern, recursive=True)

    def _video_file_path(self, video_id):
        return self._v3c_original_video_path(video_id)
