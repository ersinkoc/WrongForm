# ADR 0439 — Export eklerinin ve satır hook'unun kapsamı

Durum: Kabul edildi

## Bağlam

ZIP, seçilen yanıtların dosyalarını taşıyabilir. Bir yanıtın sahibi olması, dosyanın dışa aktarılabilecek bir alandan geldiğini tek başına göstermez.

## Karar

Ekler yalnız `includeFiles` seçili ZIP çıktısında okunur. Yanıtın kendi yayınındaki dosya alanı, seçilen yayında aynı düğüm ve alan türüyle bulunmalıdır. İki yayında da hassas işaretli alanlar dışarıda kalır. Dosya kaydı aynı tenant ve yanıtın sahibi olduğu, SHA-256 kaydı bulunan `clean` dosyayı doğrular. Dosya baytları özel depodan akarken uzunluk ve özet denetlenir.

`export.row`, etkin ve güncel eklentilere yalnız form kimliği, çalışma alanı, yayın kimliği, çıktı kolonları ve o satırın hücrelerini verir. Bir eklentinin döndürdüğü hücreler JSON olmalı ve kolon sayısını korumalıdır. Geçersiz sonuçta hazırlanan satır kullanılır.

Biçim eklentisi çekirdek paket listesine ve dağıtım kilidine girer. Yeni kuruluşlar kurulu biçim eklentisini etkin alır. Mevcut kuruluşlar kendi eklenti seçimlerini yönetir.

## Sonuçlar

Arşiv, filtre dışındaki yanıtlardan ve hassas alanlardan dosya almaz. Dosya kaydı ile depo içeriği uyuşmadığında çıktı tamamlanmaz.
