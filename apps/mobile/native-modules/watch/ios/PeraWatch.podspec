Pod::Spec.new do |s|
  s.name           = 'PeraWatch'
  s.version        = '1.0.0'
  s.summary        = 'Apple Watch companion bridge'
  s.description    = 'Relays state, QR codes and images to the paired watch over WatchConnectivity and carries its actions back to JS'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '16.4'
  }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'WatchConnectivity', 'CoreImage', 'ImageIO', 'UniformTypeIdentifiers', 'UserNotifications'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
