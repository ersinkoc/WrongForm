# ADR 0400 — Kuruluş tema kayıtlarının yönetimi

Durum: Kabul edildi

## Bağlam

Form metadata'sı bir tema kaydına bağlanabilir. Doldurma belgesi mevcut paletlerden ve doğrulanmış CSS'ten yararlanır. Tema düzenleyicisi için güncel kayıt ve önizleme doğrulaması gerekir.

## Karar

Tema kayıtları `themes:manage` izniyle sayfalanır ve revizyon ETag'i ile güncellenir. Oluşturma çağrısı idempotenttir. Yeni yazımlar ortak palet ve yerleşim şemasını kullanır. Yönetim ekranı yazılan CSS metnini düzenleme için saklar. Sunucu aynı temizleyiciyi kayıttan önce, önizlemede ve yayında çalıştırır.

Arşivleme geri alınabilir. Arşivli tema mevcut formda uygulanmaya devam eder ve yeni atama için seçilemez. Form ataması var olan form metadata güncellemesini kullanır. Logo ve arka plan aynı tenant'ın doğrulanmış görsel dosyasına işaret eder.

## Sonuçlar

Eski tema paletleri okunabilir. Tema ayarları form yayın sürümüne kopyalanmaz. Güncellemeler yeni açılan form oturumunda görünür.
