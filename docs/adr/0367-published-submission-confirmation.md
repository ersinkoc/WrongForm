# ADR 0367 — Yayımlanmış onayı kaydedilen yanıtla hesapla

Durum: Kabul edildi

## Bağlam

Bir form, cevaba göre farklı teşekkür metni veya yönlendirme gösterebilir. Kayıt anındaki sıra ve durum onay ifadesine açıktır.

## Karar

Onay, gönderim için seçilen yayın ve kalıcı kayda verilen kanonik cevaplarla aynı motoru kullanır. Kabul sırasında alınan seçenek ve doğrulama sonuçları yalnız güncel parametreleri hâlâ eşleşiyorsa motor tarafından tekrar uygulanır. `$submission`, saklanan sıra, durum, etiket ve kayıt zamanını taşır.

İlk doğru `submit.rules` maddesi seçilir. Metin düz başlık ve gövde olarak çözülür. Yönlendirme için kimlik bilgisi içermeyen HTTP(S) adresi veya kurulumun kendi origin'indeki güvenli yol kabul edilir. Geçersiz adres varsayılan metne, yayın varsayılanı yönlendirmeyse yerleşik teşekkür metnine döner.

## Sonuçlar

Onay tarayıcıda tekrar yorumlanmadan gösterilebilir. Atlanan alanlardan gelen ham cevapların onaya taşınması engellenir.
