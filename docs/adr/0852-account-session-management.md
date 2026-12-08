# ADR 0852 — Hesabın kendi oturumlarını yönetmesi

Durum: Kabul edildi

## Bağlam

Kullanıcı, giriş yaptığı cihazları görmeli ve artık kullandığı başka bir cihazın oturumunu kapatabilmelidir.

## Karar

Mevcut doğrulanmış, MFA beklemeyen hesabın geçerli oturumlarını sayfala. Kayıt belirteç veya özet taşımaz. Kuruluş sağlayıcısının açtığı SAML ve OIDC oturumları yalnız aynı kuruluş, sağlayıcı ve revizyondaki kayıtları görür. Hesap genelinden açılan oturum hesabın tüm geçerli oturumlarını görebilir.

İptalde CSRF, aktörün geçerli oturumu ve hedef kapsam aynı işlemde denetlenir. İstek sahibinin hesap satırı oturum satırlarından önce kilitlenir. Geçerli oturum çıkış yoluyla kapanır. Başka veya artık geçersiz kayıtlar 204 ile aynı davranır. Gerçek iptal bir denetim kaydı üretir.

## Sonuçlar

Kullanıcı başka cihazın oturumunu kapatırken kendi ekranında çalışmaya devam eder. Sağlayıcıyla giren hesap genel oturumları değiştiremez.
