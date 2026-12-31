# frozen_string_literal: true
require 'minitest/autorun'
require 'tempfile'

module UI
  class << self
    attr_reader :messages, :errors
    def reset!; @messages = []; @errors = []; end
    def user_error!(message); raise message; end
    def message(text); @messages << text; end
    def error(text); @errors << text; end
    def important(_); end
  end
end

# The real Android lanes, build step included, against recorded actions: no
# Fastlane gems, builds or uploads.
class AndroidSymbolsLaneHost
  attr_reader :actions
  attr_accessor :failing_task, :failure_message
  def initialize
    @actions = []
    @lanes = {}
  end
  def platform(name); @platform = name; yield; end
  def default_platform(_); end
  def before_all; end
  def desc(_); end
  def lane(name, &block); @lanes[[@platform, name]] = block; end
  alias private_lane lane
  def invoke(name, options = {}); @lanes.fetch([:android, name]).call(options); end
  def gradle(options)
    @actions << [:gradle, [options]]
    raise failure_message if options[:task] == failing_task
  end
  def method_missing(name, *args)
    return invoke(name, *args) if @lanes.key?([:android, name])
    @actions << [name, args]
    nil
  end
  def respond_to_missing?(*); true; end
end

class AndroidSymbolsLaneTest < Minitest::Test
  FASTFILE = File.expand_path('../../apps/mobile/fastlane/Fastfile', __dir__)
  UPLOAD = ':app:uploadCrashlyticsSymbolFileRelease'
  NOT_UPLOADED = 'Native symbols were NOT uploaded to Crashlytics for build 4242. ' \
                 'Its native crashes will have no readable frames. The release is not affected.'

  def setup
    @original_env = ENV.to_h
    ENV['CI'] = 'true'
    ENV.delete('GITHUB_ACTIONS')
    ENV.delete('CI_RELEASE_NOTES_SUMMARY')
    ENV.delete('ANDROID_PACKAGE_NAME')
    UI.reset!
    @host = AndroidSymbolsLaneHost.new
    @host.instance_eval(File.read(FASTFILE, encoding: 'UTF-8'), FASTFILE)
    @host.define_singleton_method(:resolve_build_number) { 4242 }
    @host.define_singleton_method(:resolve_marketing_version) { '1.2.3' }
  end

  def teardown; ENV.replace(@original_env); end

  def names; @host.actions.map(&:first); end
  def gradle_calls; @host.actions.select { |name, _| name == :gradle }.map { |_, args| args.first }; end
  def tasks; gradle_calls.map { |call| call[:task] }; end

  def test_hands_the_firebase_page_to_pera_ci_only
    shared = Module.new
    shared.const_set(:FIREBASE_APP_DISTRO_RELEASE, :release)
    Object.const_set(:SharedValues, shared)
    @host.define_singleton_method(:lane_context) { { release: { testingUri: 'https://firebase.example/r/1' } } }
    Tempfile.create('output') do |output|
      ENV.delete('CI_OUTPUT')
      @host.invoke(:deploy_firebase)
      assert_empty File.read(output.path)
      ENV['CI_OUTPUT'] = output.path
      @host.invoke(:deploy_firebase)
      assert_equal "install_url=https://firebase.example/r/1\n", File.read(output.path)
    end
  ensure
    Object.send(:remove_const, :SharedValues) if Object.const_defined?(:SharedValues)
  end

  def test_uploads_once_after_delivering_to_play_and_firebase
    @host.invoke(:deploy_internal)
    assert_equal ['clean bundle', 'assemble', UPLOAD], tasks
    assert_equal 'android/', gradle_calls.last[:project_dir]
    assert_operator names.index(:upload_to_play_store), :<, names.rindex(:gradle)
    assert_operator names.index(:firebase_app_distribution), :<, names.rindex(:gradle)
    assert_includes UI.messages, 'Native symbols uploaded to Crashlytics'
    assert_empty UI.errors
  end

  def test_uploads_after_distributing_to_firebase
    @host.invoke(:deploy_firebase)
    assert_equal ['clean assemble', UPLOAD], tasks
    assert_operator names.index(:firebase_app_distribution), :<, names.rindex(:gradle)
  end

  def test_uploads_after_the_build_only_lanes
    @host.invoke(:build_staging)
    @host.invoke(:build_production)
    assert_equal ['clean bundle', UPLOAD, 'clean bundle', UPLOAD], tasks
  end

  def test_uploads_nothing_off_ci
    ENV.delete('CI')
    @host.invoke(:deploy_firebase)
    assert_equal ['clean assemble'], tasks
  end

  def test_a_failed_upload_does_not_stop_the_release
    @host.failing_task = UPLOAD
    @host.failure_message = 'upload rejected'
    @host.invoke(:deploy_internal)
    assert_equal ['clean bundle', 'assemble', UPLOAD], tasks
    assert_includes names, :upload_to_play_store
    assert_includes names, :firebase_app_distribution
    assert_equal [NOT_UPLOADED, 'upload rejected'], UI.errors
    refute_includes UI.messages, 'Native symbols uploaded to Crashlytics'
  end

  def test_logs_only_the_first_line_of_the_upload_error
    @host.failing_task = UPLOAD
    @host.failure_message = "Exit status of command './gradlew' was 1 instead of 0.\n> Task FAILED\nBUILD FAILED"
    @host.invoke(:build_staging)
    assert_equal [NOT_UPLOADED, "Exit status of command './gradlew' was 1 instead of 0."], UI.errors
  end

  def test_a_failed_build_fails_the_lane_and_uploads_nothing
    @host.failing_task = 'clean bundle'
    @host.failure_message = 'compile error'
    error = assert_raises(RuntimeError) { @host.invoke(:deploy_internal) }
    assert_equal 'compile error', error.message
    assert_equal ['clean bundle'], tasks
    refute_includes names, :upload_to_play_store
  end
end
