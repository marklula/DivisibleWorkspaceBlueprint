# Refresh Presenter Track in the running Primary macro

Presenter Track can be configured after the Primary Codec has passed startup verification. The Primary runtime will recognize changes to availability and camera assignment while running, so the installer can verify tracking without restarting the macro runtime or interrupting other macros. This places responsibility for keeping camera selection and presenter detection current in the Primary runtime, including when configuration changes outside the installer.
