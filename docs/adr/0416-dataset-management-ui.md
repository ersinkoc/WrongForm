# ADR 0416 — Kuruluş veri setleri ve form düzenleyici seçimi

Durum: Kabul edildi

## Bağlam

Yönetim API'si sürümlü satır yüklemelerini ve kolonları saklıyor. Form sahibi bunları kuruluş panelinden ve düzenleyiciden yönetebilmeli.

## Karar

Kuruluş kataloğu mevcut `datasets:manage` yetkisini ve yönetim uçlarını kullanır. Oluşturma sırasında ad, otomatik önerilen anahtar, tipli kolonlar ve satır kimliği seçilir. İlk yüklemeden sonra kolon şeması sabitlenir. Arşiv ve geri açma mevcut ETag işlemleridir.

Ayrıntıda etkin sürümün satırları sayfalanır. CSV ve JSON yüklemeleri kullanıcıdan açık replace veya upsert modu alır. İlk yüklemede varsayılan tam değiştirme, sonraki yüklemelerde güncelleme ve eklemedir. Aynı dosya ve mod için yeniden deneme anahtarı korunur. Başarı etkin sürümü yeniler. Hata satır ve kolon konumuyla gösterilir.

Form düzenleyicide, veri seti yönetim yetkisi olan form düzenleyicisi etkin veri setini ve uyumlu kolonları seçer. Taslak denetimi ve yayın aynı tenant kapsamındaki etkin veri setini ve kolon tiplerini doğrular. Yayın kaydı tamamlanana kadar ilgili veri seti kayıtları paylaşımlı kilitle tutulur. Düzenleyici satır kimliğini ve uygun bir metin etiket sütununu önerir. Alanın kaynak ayarı tek işlemde taslağa yazılır. Elle girilen seçenekler kaynağa geçildiğinde saklanır.

## Sonuçlar

İçe aktarma, arşiv ve yayın değerlendirmesi mevcut sunucu hizmetleri üzerinden çalışır. Kataloğu yönetme ve form taslağını değiştirme izinleri korunur.
