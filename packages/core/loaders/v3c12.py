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
    ):
        super().__init__(
            name=name,
            data_server_url=data_server_url,
            scenes_root_folder=v3c_root_folder,
            frames_root_folder=v3c_root_folder,
            video_root_folder=video_root_folder,
            extraction=extraction,
            debug=debug,
        )

    def _get_scene_files(self):
        pattern = os.path.join(self.scenes_root_folder, "**", "*-scenes.csv")
        return glob.glob(pattern, recursive=True)

    def _video_file_path(self, video_id):
        return self._v3c_medium_video_path(video_id)
