# 0133 — Yönetim genel bakışı ve demo kurulumu

Durum: Kabul edildi

## Bağlam

Yönetim ekranı, kuruluşlar ve planlar boşken ilk erişimde sınırlı bağlam veriyor. Yerel denemelerde izinli örnek veriye ve dar ekranda gezinmeye ihtiyaç var.

## Karar

- Genel bakış, oturumun platform rolü ve etkin kuruluşuna göre mevcut API’leri okur. Sayfalı kaynak sayısı `+` ile gösterilir. Kuruluş değişimi mevcut oturum ucunu kullanır.
- Masaüstünde yan gezinme, dar ekranda Radix Dialog kullanılır. Gezinme ve özet bağlantıları mevcut izin görünürlüğünü paylaşır. Hesap e-postası ve kimliği Radix Popover ile erişilebilir.
- `wrongform seed-demo` kurulum bağlantısıyla isteğe bağlı olarak `demo-starter`, `demo-team`, `demo-business` planlarını ve `wrongform-demo` kuruluşunu oluşturur. Kuruluş, mevcut etkin bir platform yöneticisine atanır. Birden çok yönetici varsa e-posta gerekir.
- Seed, plan ve tenant oluşturma servislerini kullanır. Demo ad alanındaki mevcut kayıtlar korunur. Var olan demo slug’ı, seçilen yönetici etkin kuruluş sahibi değilse çakışma sayılır. İlk işlemde kök alanın altında İnsan Kaynakları, Operasyon ve Satın Alma oluşturulur.

## Sonuçlar

Kurulum, demo verilerini operatör komutuyla alır. Hesap parolaları ve e-posta yapılandırması mevcut kurulumdan gelir. Platform ve tenant olayları normal denetim akışına girer.
