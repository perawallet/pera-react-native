Pod::Spec.new do |s|
  s.name           = 'PeraKeyValueIntegrity'
  s.version        = '1.0.0'
  s.summary        = 'Pre-open integrity check for the default MMKV file'
  s.description    = "Detects a damaged MMKV file and copies it aside before it is opened"
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '16.4'
  }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
  s.exclude_files = "Tests/**/*"

  s.test_spec 'Tests' do |test_spec|
    test_spec.source_files = "Tests/**/*.swift"
  end
end
