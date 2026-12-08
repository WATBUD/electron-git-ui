import React, { useState } from 'react';
import { Button, Space, Input, Select, Switch, Divider, Tag, message } from 'antd';
import { 
  PlayCircleOutlined, 
  PauseCircleOutlined, 
  SaveOutlined, 
  ReloadOutlined, 
  WindowsOutlined 
} from '@ant-design/icons';
import { useT } from '@renderer/shared/i18n';

const { Option } = Select;

export const Toolbar = ({
  isRecording,
  isPlaying,
  recordedActions = [],
  macroName,
  setMacroName,
  targetWindow,
  setTargetWindow,
  availableWindows = [],
  selectedWindowId,
  setSelectedWindowId,
  speed,
  setSpeed,
  loop,
  setLoop,
  onStartRecording,
  onStopRecording,
  onPlayMacro,
  onStopPlaying,
  onSaveMacro,
  onRefreshWindowList,
  onWindowSelect
}) => {
  const t = useT();
  const handleWindowSelect = (windowId) => {
    setSelectedWindowId(windowId);
    const window = availableWindows.find(w => w.id === windowId);
    if (window) {
      setTargetWindow(window.title);
      onWindowSelect?.(window);
      message.success(t('macro.selectedWindow', { title: window.title }));
    }
  };

  return (
    <div className="recorder-controls">
      <Space wrap>
        {!isRecording ? (
          <Button 
            type="primary" 
            danger 
            onClick={onStartRecording}
            icon={<PlayCircleOutlined />}
            disabled={isPlaying}
          >
            {t('macro.record')}
          </Button>
        ) : (
          <Button 
            type="primary" 
            onClick={onStopRecording}
            icon={<PauseCircleOutlined />}
          >
            {t('macro.stop')}
          </Button>
        )}
        
        {!isPlaying ? (
          <Button 
            type="primary" 
            onClick={onPlayMacro}
            disabled={recordedActions.length === 0 || isRecording}
            icon={<PlayCircleOutlined />}
          >
            {t('macro.play')}
          </Button>
        ) : (
          <Button 
            onClick={onStopPlaying}
            icon={<PauseCircleOutlined />}
            disabled={isRecording}
          >
            {t('macro.stop')}
          </Button>
        )}
        
        <Button 
          type="primary" 
          onClick={onSaveMacro}
          disabled={recordedActions.length === 0 || isRecording || isPlaying}
          icon={<SaveOutlined />}
        >
          {t('macro.saveMacro')}
        </Button>
        
        <Input
          placeholder={t('macro.namePlaceholder')}
          value={macroName}
          onChange={(e) => setMacroName(e.target.value)}
          style={{ width: 200 }}
          disabled={recordedActions.length === 0 || isRecording || isPlaying}
        />
      </Space>
      
      <Divider style={{ margin: '16px 0' }} />
      
      <div className="macro-settings">
        <Space wrap>
          <div className="setting-group">
            <span className="setting-label">{t('macro.targetWindow')}</span>
            <Space.Compact>
              <Button 
                icon={<ReloadOutlined />}
                onClick={onRefreshWindowList}
                disabled={isRecording || isPlaying}
                title={t('macro.refreshWindows')}
              />
              {availableWindows.length > 0 ? (
                <Select
                  value={selectedWindowId}
                  onChange={handleWindowSelect}
                  style={{ width: 300 }}
                  placeholder={t('macro.selectWindow')}
                  disabled={isRecording || isPlaying}
                  showSearch
                  filterOption={(input, option) =>
                    option.children.toLowerCase().includes(input.toLowerCase())
                  }
                >
                  {availableWindows.map(win => (
                    <Option key={win.id} value={win.id}>
                      <Space>
                        <WindowsOutlined />
                        {win.title}
                        {win.type === 'macos-app' && <Tag color="green">macOS</Tag>}
                        {win.type === 'electron' && <Tag color="blue">Electron</Tag>}
                      </Space>
                    </Option>
                  ))}
                </Select>
              ) : (
                <Input 
                  value={targetWindow}
                  onChange={(e) => setTargetWindow(e.target.value)}
                  style={{ width: 200 }}
                  placeholder={t('macro.windowPlaceholder')}
                  disabled={isRecording || isPlaying}
                />
              )}
            </Space.Compact>
          </div>
          
          <div className="setting-group">
            <span className="setting-label">{t('macro.speed')}</span>
            <Select 
              value={speed} 
              onChange={setSpeed}
              style={{ width: 100 }}
              disabled={isRecording || isPlaying}
            >
              <Option value={0.5}>0.5x</Option>
              <Option value={0.75}>0.75x</Option>
              <Option value={1.0}>1.0x</Option>
              <Option value={1.5}>1.5x</Option>
              <Option value={2.0}>2.0x</Option>
            </Select>
          </div>
          
          <div className="setting-group">
            <span className="setting-label">{t('macro.loop')}</span>
            <Switch 
              checked={loop} 
              onChange={setLoop}
              disabled={isRecording || isPlaying}
            />
          </div>
        </Space>
      </div>
    </div>
  );
};

export default Toolbar;