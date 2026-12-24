from app.main import parse_cors_settings


def test_parse_cors_settings_defaults_and_custom_origins():
    origins, allow_creds = parse_cors_settings(None)
    assert origins == ["http://localhost:5173", "http://127.0.0.1:5173"]
    assert allow_creds is True

    origins_blank, allow_creds_blank = parse_cors_settings(" ,  ")
    assert origins_blank == ["http://localhost:5173", "http://127.0.0.1:5173"]
    assert allow_creds_blank is True

    custom, custom_creds = parse_cors_settings("https://app.example.com, https://staging.example.com")
    assert custom == ["https://app.example.com", "https://staging.example.com"]
    assert custom_creds is True


def test_parse_cors_settings_disables_credentials_for_wildcard():
    origins, allow_creds = parse_cors_settings("*")
    assert origins == ["*"]
    assert allow_creds is False

    mixed, mixed_creds = parse_cors_settings("http://localhost:5173, *")
    assert mixed == ["http://localhost:5173", "*"]
    assert mixed_creds is False
